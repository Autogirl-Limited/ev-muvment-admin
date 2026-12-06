"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput, SkeletonRows } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import { authoriseHolds, checkHolds, listActiveHolds, listHoldHistory, type DriverHold } from "@/lib/api/payment-holds";
import { formatDateTime, formatRelative, LAGOS, naira } from "@/lib/format";
import { useSearchState, useUrlState } from "@/lib/hooks/use-url-state";
import { LIST_PAGE_SIZE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

type Tab = "active" | "history";

function errorText(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function dayLabel(date: string) {
  return new Intl.DateTimeFormat("en-NG", { timeZone: LAGOS, weekday: "short", day: "numeric", month: "short" }).format(
    new Date(`${date}T12:00:00+01:00`),
  );
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

function Stat({ label, value, tone = "neutral", hint }: { label: string; value: string; tone?: "neutral" | "danger" | "success"; hint?: string }) {
  const color = tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : "text-foreground";
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ authorise dialog */

function AuthoriseDialog({ drivers, onClose, onDone }: { drivers: DriverHold[]; onClose: () => void; onDone: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [reopen, setReopen] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const unpaid = drivers.filter((driver) => !driver.covered);
  const unpaidTotal = unpaid.reduce((sum, driver) => sum + driver.remaining, 0);
  const single = drivers.length === 1 ? drivers[0] : null;

  const authorise = useMutation({
    mutationFn: () => authoriseHolds({ driver_ids: drivers.map((d) => d.driver_id), note, reopen_pickup: reopen }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.paymentHolds.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.scheduleOverrides.all });
      const reopened = result.windows_reopened ? ` ${plural(result.windows_reopened, "pick-up window")} re-opened for an hour.` : "";
      if (result.drivers_released === 0) {
        toast.info("These drivers were already authorised.");
      } else {
        toast.success(
          `${single && result.drivers_released === 1 ? single.driver_name : plural(result.drivers_released, "driver")} can start their shift now.${reopened}`,
        );
      }
      onDone();
    },
    onError: (err) => setError(errorText(err, "Couldn't authorise these drivers.")),
  });

  return (
    <Modal
      open={drivers.length > 0}
      onClose={onClose}
      title={single ? `Authorise ${single.driver_name}` : `Authorise ${drivers.length} drivers`}
      size="lg"
      dismissible={!authorise.isPending}
    >
      {drivers.length > 0 && (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            {single ? "They" : "These drivers"} will be able to start the pick-up checklist straight away, without waiting to pay
            the balance into their DVA, and get a notification telling them so.
          </p>

          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {drivers.map((driver) => (
              <li key={driver.driver_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{driver.driver_name}</p>
                  <p className="text-xs text-muted">
                    Owed {naira(driver.owed)} · paid {naira(driver.paid_since)}
                  </p>
                </div>
                {driver.covered ? (
                  <Badge tone="success" dot>Paid</Badge>
                ) : (
                  <Badge tone="danger" dot>Owes {naira(driver.remaining)}</Badge>
                )}
              </li>
            ))}
          </ul>

          {unpaid.length > 0 && (
            <Alert tone="error">
              {single
                ? `${single.driver_name} still owes ${naira(unpaidTotal)}. Only authorise if they've paid another way or you've agreed to let them work.`
                : `${plural(unpaid.length, "driver")} here still ${unpaid.length === 1 ? "owes" : "owe"} ${naira(unpaidTotal)} in total. Only authorise if they've paid another way or you've agreed to let them work.`}
            </Alert>
          )}

          <Field
            label="Note (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 500))}
            placeholder={unpaid.length ? "e.g. Paid cash at the office" : "e.g. Payment confirmed"}
          />

          <div className="flex items-start justify-between gap-4 rounded-xl bg-subtle/60 p-3.5">
            <div className="text-sm">
              <p className="font-medium">Re-open the pick-up time if it has passed</p>
              <p className="mt-0.5 text-muted">
                If their pick-up window has closed (or closes in the next 30 minutes), give them one more hour from now, so they
                don&apos;t need to send a pick-up request too.
              </p>
            </div>
            <Switch checked={reopen} onChange={setReopen} label="Re-open the pick-up time if it has passed" />
          </div>

          {error && <Alert tone="error">{error}</Alert>}
          <ModalActions>
            <Button variant="secondary" onClick={onClose} disabled={authorise.isPending}>Cancel</Button>
            <Button
              onClick={() => {
                setError(null);
                authorise.mutate();
              }}
              loading={authorise.isPending}
            >
              <Icon name="check" className="size-4" />
              {single ? "Authorise driver" : `Authorise ${drivers.length} drivers`}
            </Button>
          </ModalActions>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ on hold */

function HoldRow({
  driver,
  selected,
  canAuthorise,
  onToggle,
  onAuthorise,
}: {
  driver: DriverHold;
  selected: boolean;
  canAuthorise: boolean;
  onToggle: () => void;
  onAuthorise: () => void;
}) {
  const progress = driver.owed > 0 ? Math.min(1, driver.paid_since / driver.owed) : 1;
  return (
    <li className={`flex gap-3 px-4 py-4 transition sm:px-6 ${selected ? "bg-brand-soft/40" : ""}`}>
      {canAuthorise && (
        <label className="flex shrink-0 cursor-pointer items-start pt-1 pointer-coarse:-m-2 pointer-coarse:p-2">
          <span className="sr-only">Select {driver.driver_name}</span>
          <input type="checkbox" checked={selected} onChange={onToggle} className="size-5 accent-[var(--brand)]" />
        </label>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/drivers/${driver.driver_id}`} className="font-medium hover:underline">
              {driver.driver_name}
            </Link>
            {driver.vehicle_plate_number && <span className="font-mono text-xs text-muted">{driver.vehicle_plate_number}</span>}
            {driver.covered ? (
              <Badge tone="success" dot>Paid · unlocking</Badge>
            ) : (
              <Badge tone="danger" dot>Owes {naira(driver.remaining)}</Badge>
            )}
          </div>
          <p className="text-sm text-muted">
            {driver.days.map((day, index) => (
              <span key={day.hold_id}>
                {index > 0 && " · "}
                {dayLabel(day.variance_date)}: collected {naira(day.bolt_cash)}, paid {naira(day.dva_amount)}{" "}
                <span className="font-medium text-danger">(short {naira(day.shortfall)})</span>
              </span>
            ))}
          </p>
          <div className="flex items-center gap-3">
            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-subtle" aria-hidden>
              <div className={`h-full rounded-full ${driver.covered ? "bg-success" : "bg-brand"}`} style={{ width: `${progress * 100}%` }} />
            </div>
            <p className="text-xs text-muted">
              Paid {naira(driver.paid_since)} of {naira(driver.owed)} · unlocks by itself at {naira(driver.owed)} · on hold {formatRelative(driver.held_since)}
              {driver.phone && (
                <>
                  {" · "}
                  <a href={`tel:${driver.phone}`} className="hover:text-foreground hover:underline">{driver.phone}</a>
                </>
              )}
            </p>
          </div>
        </div>
        {canAuthorise && (
          <Button variant={driver.covered ? "primary" : "secondary"} onClick={onAuthorise} className="shrink-0">
            <Icon name="check" className="size-4" /> Authorise
          </Button>
        )}
      </div>
    </li>
  );
}

function ActiveHolds({ isAdmin }: { isAdmin: boolean }) {
  const url = useUrlState();
  const search = useSearchState(url);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [authorising, setAuthorising] = useState<DriverHold[]>([]);

  const holds = useQuery({
    queryKey: queryKeys.paymentHolds.active(search.committed),
    queryFn: ({ signal }) => listActiveHolds(search.committed, signal),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });

  const check = useMutation({
    mutationFn: () => checkHolds(),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.paymentHolds.all });
      // Account for every short driver, so the toast adds up to what the list shows.
      const onHold = result.holds_created + result.holds_updated;
      const paid = result.already_paid ?? 0;
      const releasedBefore = result.released_before ?? 0;
      const parts = [
        onHold ? `${onHold} on hold${result.holds_created && result.holds_updated ? ` (${result.holds_created} new)` : ""}` : null,
        paid ? `${paid} had already paid and ${paid === 1 ? "was" : "were"} unlocked` : null,
        releasedBefore ? `${releasedBefore} already released` : null,
      ].filter(Boolean);
      const headline = result.drivers_short === 0
        ? `No drivers short on ${dayLabel(result.day)}`
        : `${plural(result.drivers_short, "driver")} short on ${dayLabel(result.day)}${parts.length ? `: ${parts.join(", ")}` : ""}`;
      const cleared = result.holds_cleared ? ` ${plural(result.holds_cleared, "driver")} no longer short ${result.holds_cleared === 1 ? "was" : "were"} released.` : "";
      toast.success(`${headline}.${cleared}`);
    },
    onError: (err) => toast.error(errorText(err, "Couldn't check the variance.")),
  });

  const data = holds.data;
  const drivers = useMemo(() => data?.drivers ?? [], [data]);
  // Forget selections for drivers no longer on hold (released elsewhere, or by a re-check).
  const visibleSelected = useMemo(() => drivers.filter((driver) => selected.has(driver.driver_id)), [drivers, selected]);
  const paid = drivers.filter((driver) => driver.covered);
  const allSelected = drivers.length > 0 && visibleSelected.length === drivers.length;

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectedOwed = visibleSelected.reduce((sum, driver) => sum + driver.remaining, 0);

  return (
    <>
      {data && !data.enabled && (
        <div className="mb-4">
          <Alert tone="info">Payment holds are switched off on the server (PAYMENT_HOLD_ENABLED), so drivers aren&apos;t being blocked right now.</Alert>
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="On hold" value={data ? String(data.total_drivers) : "–"} hint="Can't start their shift" tone={data?.total_drivers ? "danger" : "neutral"} />
        <Stat label="Paid in so far" value={data ? naira(data.total_owed - data.total_remaining) : "–"} hint="Towards what they owe" tone="success" />
        <Stat label="Still owed" value={data ? naira(data.total_remaining) : "–"} hint={data ? `of ${naira(data.total_owed)} short` : undefined} />
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className="flex flex-col gap-3 border-b border-border p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:max-w-xs">
            <SearchInput value={search.text} onChange={search.setText} placeholder="Search name, phone or plate" />
          </div>
          {isAdmin && drivers.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {paid.length > 0 && (
                <Button variant="secondary" onClick={() => setSelected(new Set(paid.map((d) => d.driver_id)))}>
                  <Icon name="checkAll" className="size-4" /> Select everyone who paid ({paid.length})
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => setSelected(allSelected ? new Set() : new Set(drivers.map((d) => d.driver_id)))}
              >
                {allSelected ? "Clear selection" : `Select all (${drivers.length})`}
              </Button>
            </div>
          )}
        </div>

        {holds.isLoading ? (
          <SkeletonRows rows={5} columns={4} />
        ) : holds.isError ? (
          <ErrorState message={holds.error.message} onRetry={() => holds.refetch()} />
        ) : drivers.length > 0 ? (
          <ul className="divide-y divide-border">
            {drivers.map((driver) => (
              <HoldRow
                key={driver.driver_id}
                driver={driver}
                canAuthorise={isAdmin}
                selected={selected.has(driver.driver_id)}
                onToggle={() => toggle(driver.driver_id)}
                onAuthorise={() => setAuthorising([driver])}
              />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon="check"
            title={search.committed ? "No driver matches" : "No one is on hold"}
            action={
              isAdmin && !search.committed && data?.enabled ? (
                <Button variant="secondary" onClick={() => check.mutate()} loading={check.isPending}>
                  <Icon name="refresh" className="size-4" /> Check {data ? dayLabel(data.latest_day) : "yesterday"} again
                </Button>
              ) : undefined
            }
          >
            {search.committed
              ? "Try another name, phone number or plate."
              : "Every driver has paid in what they collected on Bolt. Drivers who come up short are put on hold after the 5:00 AM Bolt vs DVA report, and unlocked automatically once they pay the balance."}
          </EmptyState>
        )}
      </section>

      {isAdmin && visibleSelected.length > 0 && (
        <div className="sticky bottom-4 z-20 mt-4 flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 shadow-lg sm:flex-row sm:items-center sm:justify-between sm:p-4">
          <p className="text-sm">
            <span className="font-semibold">{plural(visibleSelected.length, "driver")} selected</span>
            {selectedOwed > 0 && <span className="text-muted"> · {naira(selectedOwed)} still unpaid</span>}
          </p>
          <div className="flex gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
            <Button variant="secondary" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button onClick={() => setAuthorising(visibleSelected)}>
              <Icon name="check" className="size-4" /> Authorise {plural(visibleSelected.length, "driver")}
            </Button>
          </div>
        </div>
      )}

      {isAdmin && data?.enabled && drivers.length > 0 && (
        <p className="mt-4 text-xs text-muted">
          Holds are placed after the 5:00 AM report.{" "}
          <button type="button" className="font-medium text-brand hover:underline disabled:opacity-50" onClick={() => check.mutate()} disabled={check.isPending}>
            {check.isPending ? "Checking…" : `Check ${dayLabel(data.latest_day)} again`}
          </button>{" "}
          to pick up late Bolt rides or transfers.
        </p>
      )}

      <AuthoriseDialog
        key={authorising.map((d) => d.driver_id).join(",") || "none"}
        drivers={authorising}
        onClose={() => setAuthorising([])}
        onDone={() => {
          const done = new Set(authorising.map((d) => d.driver_id));
          setSelected((current) => new Set([...current].filter((id) => !done.has(id))));
          setAuthorising([]);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ history */

function HoldHistory() {
  const url = useUrlState();
  const search = useSearchState(url);
  const filters = { page: url.page, page_size: LIST_PAGE_SIZE, search: search.committed };
  const history = useQuery({
    queryKey: queryKeys.paymentHolds.history(filters),
    queryFn: ({ signal }) => listHoldHistory(filters, signal),
  });
  const items = history.data?.items ?? [];

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="border-b border-border p-3">
        <div className="w-full sm:max-w-xs">
          <SearchInput value={search.text} onChange={search.setText} placeholder="Search name, phone or plate" />
        </div>
      </div>
      {history.isLoading ? (
        <SkeletonRows rows={6} columns={4} />
      ) : history.isError ? (
        <ErrorState message={history.error.message} onRetry={() => history.refetch()} />
      ) : items.length > 0 ? (
        <>
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 px-4 py-3.5 sm:px-6 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <Link href={`/drivers/${item.driver_id}`} className="font-medium hover:underline">{item.driver_name}</Link>
                    {item.vehicle_plate_number && <span className="font-mono text-xs text-muted">{item.vehicle_plate_number}</span>}
                  </p>
                  <p className="text-sm text-muted">
                    {dayLabel(item.variance_date)}: collected {naira(item.bolt_cash)}, paid {naira(item.dva_amount)}, short {naira(item.shortfall)}
                  </p>
                </div>
                <div className="text-sm md:text-right">
                  <p>
                    {item.authorised_by_name ? (
                      <>Authorised by <span className="font-medium">{item.authorised_by_name}</span></>
                    ) : (
                      <span className="text-muted">Unlocked automatically</span>
                    )}
                  </p>
                  <p className="text-xs text-muted">
                    {item.authorised_at ? formatDateTime(item.authorised_at) : ""}
                    {item.authorise_note && ` · "${item.authorise_note}"`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <Pagination pagination={history.data?.pagination} onPage={(page) => url.set({ page })} noun="holds" />
        </>
      ) : (
        <EmptyState icon="clock" title="No history yet">
          Holds show up here once they&apos;ve been authorised.
        </EmptyState>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export function PaymentHoldsPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const url = useUrlState();
  const tab: Tab = url.get("tab") === "history" ? "history" : "active";

  if (!isStaff) return <AccessDenied />;

  return (
    <div>
      <ConfigPageHeader
        icon="lock"
        title="Payment holds"
        description="Drivers who paid in less than the cash they collected on Bolt can't start their pick-up checklist. Each driver is unlocked automatically the moment their DVA payments cover the balance. You can also authorise one driver or many yourself, e.g. if they paid in cash."
        showBackLink={false}
      />

      <div className="mb-4 flex gap-2">
        {(
          [
            ["active", "On hold"],
            ["history", "History"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => url.set({ tab: value === "active" ? undefined : value, page: undefined, q: undefined })}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
              tab === value ? "bg-brand text-brand-foreground" : "bg-subtle text-muted hover:bg-subtle/70 hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "active" ? <ActiveHolds key="active" isAdmin={isAdmin} /> : <HoldHistory key="history" />}

      {!isAdmin && (
        <div className="mt-4">
          <Alert tone="info">You can see who is on hold, but only administrators can authorise drivers.</Alert>
        </div>
      )}
    </div>
  );
}
