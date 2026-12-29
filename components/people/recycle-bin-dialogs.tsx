"use client";

import { useState, type ReactNode } from "react";

import { Icon } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal, ModalActions } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import type { DeletedDriver, ManagedUser } from "@/lib/api/users";
import { fullName, naira } from "@/lib/format";
import { useDeleteUser, useDeletedDriver, useEraseDriver, useRestoreDriver } from "@/lib/query/users";

const errorText = (error: unknown, fallback: string) => (error instanceof ApiError ? error.message : fallback);

type Person = Pick<ManagedUser, "id" | "first_name" | "last_name" | "username">;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function recordsText(records: DeletedDriver["records"]) {
  return [
    plural(records.transfers, "bank transfer"),
    plural(records.wallet_allocations, "wallet allocation"),
    plural(records.charge_sessions, "charge session"),
    plural(records.checklists, "checklist"),
  ];
}

function Points({ title, tone, children }: { title: string; tone: "keep" | "remove"; children: ReactNode[] }) {
  return (
    <div className="space-y-2">
      <p className="font-medium text-foreground">{title}</p>
      <ul className="space-y-1.5">
        {children.filter(Boolean).map((child, index) => (
          <li key={index} className="flex items-start gap-2.5">
            <Icon name={tone === "keep" ? "check" : "x"} className={`mt-0.5 size-4 shrink-0 ${tone === "keep" ? "text-success" : "text-danger"}`} />
            <span className="min-w-0">{child}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Delete (move to the recycle bin) ----------
export function MoveToBinDialog({ driver, onClose, onDeleted }: { driver: ManagedUser | null; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={driver !== null} onClose={onClose} dismissible={!busy} title={driver ? `Delete ${fullName(driver)}?` : "Delete driver"}>
      {driver && <MoveToBinBody driver={driver} onClose={onClose} onDeleted={onDeleted} onBusy={setBusy} />}
    </Modal>
  );
}

function MoveToBinBody({ driver, onClose, onDeleted, onBusy }: { driver: ManagedUser; onClose: () => void; onDeleted: () => void; onBusy: (busy: boolean) => void }) {
  const remove = useDeleteUser();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const name = fullName(driver);

  const submit = () => {
    setError(null);
    onBusy(true);
    remove.mutate(driver.id, {
      onSuccess: () => {
        toast.success(`${name} was moved to the recycle bin.`);
        onDeleted();
      },
      onError: (err) => setError(errorText(err, "Couldn't delete this driver. Try again.")),
      onSettled: () => onBusy(false),
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 text-sm text-muted">
        <p>{name} moves to the recycle bin. You can restore them from there at any time.</p>
        <Points title="What happens now" tone="remove">
          {[
            "They're signed out and can't sign in.",
            "They no longer appear in driver lists and searches.",
            driver.vehicle && <><span className="font-medium text-foreground">{driver.vehicle.name}</span> is freed for another driver.</>,
          ]}
        </Points>
        <Points title="What stays" tone="keep">
          {["Their transfers, wallet, charge sessions and checklists, all under their name."]}
        </Points>
      </div>
      {driver.shift && <Alert tone="error">{name} is on shift right now. Deleting them means they can&apos;t submit their drop-off checklist.</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <ModalActions>
        <Button variant="secondary" onClick={onClose} disabled={remove.isPending}>Cancel</Button>
        <Button variant="danger" className="max-sm:px-2!" onClick={submit} loading={remove.isPending}>Move to recycle bin</Button>
      </ModalActions>
    </div>
  );
}

// ---------- Shared: load the bin entry fresh, so a dialog never acts on old facts ----------
function BinEntry({ id, onClose, children }: { id: string; onClose: () => void; children: (driver: DeletedDriver) => ReactNode }) {
  const entry = useDeletedDriver(id);
  if (entry.data) return children(entry.data);
  if (entry.isError) {
    const gone = entry.error instanceof ApiError && entry.error.status === 404;
    return (
      <div className="space-y-4">
        <Alert tone="error">{gone ? "This driver is no longer in the recycle bin. Someone may have restored or permanently deleted them." : errorText(entry.error, "Couldn't load this driver.")}</Alert>
        <ModalActions>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          {!gone && <Button onClick={() => entry.refetch()} loading={entry.isFetching}>Try again</Button>}
        </ModalActions>
      </div>
    );
  }
  return (
    <div role="status" aria-label="Loading driver" className="animate-pulse space-y-3">
      <div className="h-4 w-5/6 rounded bg-subtle" />
      <div className="h-4 w-2/3 rounded bg-subtle" />
      <div className="h-24 rounded-lg bg-subtle/60" />
    </div>
  );
}

// ---------- Restore ----------
export function RestoreDriverDialog({ driver, onClose, onRestored }: { driver: Person | null; onClose: () => void; onRestored?: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={driver !== null} onClose={onClose} dismissible={!busy} title={driver ? `Restore ${fullName(driver)}?` : "Restore driver"}>
      {driver && (
        <BinEntry key={driver.id} id={driver.id} onClose={onClose}>
          {(entry) => <RestoreBody driver={entry} onClose={onClose} onRestored={onRestored} onBusy={setBusy} />}
        </BinEntry>
      )}
    </Modal>
  );
}

function RestoreBody({ driver, onClose, onRestored, onBusy }: { driver: DeletedDriver; onClose: () => void; onRestored?: () => void; onBusy: (busy: boolean) => void }) {
  const restore = useRestoreDriver();
  const toast = useToast();
  const [returnVehicle, setReturnVehicle] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const name = fullName(driver);
  const vehicle = driver.vehicle;
  const wantsVehicle = Boolean(vehicle?.available) && returnVehicle;

  const submit = () => {
    setError(null);
    onBusy(true);
    restore.mutate(
      { id: driver.id, returnVehicle: wantsVehicle },
      {
        onSuccess: (result) => {
          if (wantsVehicle && !result.vehicle_returned) {
            toast.error(`${name} was restored, but ${vehicle?.name} was just given to someone else. Assign another vehicle.`);
          } else {
            toast.success(result.vehicle_returned ? `${name} was restored and has ${vehicle?.name} again.` : `${name} was restored.`);
          }
          onClose();
          onRestored?.();
        },
        onError: (err) => setError(errorText(err, "Couldn't restore this driver. Try again.")),
        onSettled: () => onBusy(false),
      },
    );
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 text-sm text-muted">
        <p>
          {driver.was_active
            ? `${name} goes back to the drivers list and can sign in again with the same password and passkeys.`
            : `${name} goes back to the drivers list. Their account was deactivated before it was deleted, so they can't sign in until you reactivate it.`}
        </p>
        {vehicle?.available && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-subtle/50 p-3 text-foreground">
            <input type="checkbox" checked={returnVehicle} onChange={(event) => setReturnVehicle(event.target.checked)} disabled={restore.isPending} className="mt-0.5 size-4 accent-brand" />
            <span className="min-w-0 text-sm">
              <span className="font-medium">Give back {vehicle.name}</span>
              <span className="mt-0.5 block text-xs text-muted">{vehicle.plate_number} · Nobody else is driving it.</span>
            </span>
          </label>
        )}
        {vehicle && !vehicle.available && <Alert>{vehicle.name} ({vehicle.plate_number}) has another driver now, so {name} needs a different vehicle.</Alert>}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <ModalActions>
        <Button variant="secondary" onClick={onClose} disabled={restore.isPending}>Cancel</Button>
        <Button onClick={submit} loading={restore.isPending}>Restore driver</Button>
      </ModalActions>
    </div>
  );
}

// ---------- Permanent delete ----------
export function EraseDriverDialog({ driver, onClose, onErased }: { driver: Person | null; onClose: () => void; onErased?: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={driver !== null} onClose={onClose} dismissible={!busy} title={driver ? `Permanently delete ${fullName(driver)}?` : "Permanently delete driver"}>
      {driver && (
        <BinEntry key={driver.id} id={driver.id} onClose={onClose}>
          {(entry) => <EraseBody driver={entry} onClose={onClose} onErased={onErased} onBusy={setBusy} />}
        </BinEntry>
      )}
    </Modal>
  );
}

function EraseBody({ driver, onClose, onErased, onBusy }: { driver: DeletedDriver; onClose: () => void; onErased?: () => void; onBusy: (busy: boolean) => void }) {
  const erase = useEraseDriver();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const name = fullName(driver);

  if (driver.awaiting_allocation > 0) {
    return (
      <div className="space-y-4">
        <Alert tone="error">
          {name} has {plural(driver.awaiting_allocation, "paid top-up")} not credited yet. Finish {driver.awaiting_allocation === 1 ? "it" : "them"} in EV Wallet first, then come back.
        </Alert>
        <ModalActions><Button variant="secondary" onClick={onClose}>Close</Button></ModalActions>
      </div>
    );
  }

  const confirmed = typed.trim().toLowerCase() === driver.username.toLowerCase();
  const submit = () => {
    if (!confirmed || erase.isPending) return;
    setError(null);
    onBusy(true);
    erase.mutate(driver.id, {
      onSuccess: () => {
        toast.success(`${name} was permanently deleted. Their records now show as "Deleted user".`);
        onClose();
        onErased?.();
      },
      onError: (err) => setError(errorText(err, "Couldn't delete this driver. Try again.")),
      onSettled: () => onBusy(false),
    });
  };

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <Alert tone="error">This can&apos;t be undone. {name} can never be restored.</Alert>
      <div className="space-y-4 text-sm text-muted">
        <Points title="Removed for good" tone="remove">
          {["Their name, username, email and phone number", "BVN, NIN and driver's licence number", "Password, passkeys and notifications"]}
        </Points>
        <Points title={'Kept, shown as "Deleted user"'} tone="keep">
          {[recordsText(driver.records).join(", "), "Their Bolt rides and payment holds. Your totals and reports don't change."]}
        </Points>
        {driver.ev_wallet_balance > 0 && <p>Their EV wallet still holds <span className="font-medium text-foreground">{naira(driver.ev_wallet_balance)}</span>, which nobody will be able to use.</p>}
        <p>Their bank account isn&apos;t closed at the bank. Money sent to it is still recorded under &quot;Deleted user&quot;.</p>
      </div>
      <Field label={`Type ${driver.username} to confirm`} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={erase.isPending} />
      {error && <Alert tone="error">{error}</Alert>}
      <ModalActions>
        <Button type="button" variant="secondary" onClick={onClose} disabled={erase.isPending}>Cancel</Button>
        <Button type="submit" variant="danger" className="max-sm:px-2!" loading={erase.isPending} disabled={!confirmed}>Delete permanently</Button>
      </ModalActions>
    </form>
  );
}
