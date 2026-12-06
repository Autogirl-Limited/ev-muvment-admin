"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { CompaniesPanel, CompanyPicker, companyFromParam } from "@/components/bolt-variance/companies";
import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput, type IconName } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { downloadConfirm, periodWords, useConfirm } from "@/components/ui/use-confirm";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { addDays, DateRangePicker, lagosToday, type DatePreset } from "@/components/ui/date-range-picker";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import {
  exportVariance,
  getDriverRides,
  getVariance,
  listBoltDrivers,
  searchLinkCandidates,
  startSync,
  updateBoltDriver,
  type BoltDriver,
  type SyncState,
  type VarianceReport,
  type VarianceRow,
  type VarianceStatus,
} from "@/lib/api/bolt-variance";
import { downloadBlob } from "@/lib/export/spreadsheet";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { formatDateTime, formatRelative, LAGOS, naira } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

const MAX_RANGE_DAYS = 92;
const PRESETS: DatePreset[] = ["yesterday", "today", "7", "week", "lastWeek", "month", "lastMonth"];

// ---------------------------------------------------------------- formatting

const count = new Intl.NumberFormat("en-NG");
const dayFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: LAGOS });
const whenFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: LAGOS });

const dayLabel = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));
const when = (iso: string) => `${whenFormat.format(new Date(iso))}, ${timeFormat.format(new Date(iso))}`;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const spanDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** "−₦3,000", "+₦500", "₦0" */
function signed(value: number) {
  const rounded = Math.round(value);
  if (rounded === 0) return naira(0);
  return `${rounded < 0 ? "−" : "+"}${naira(Math.abs(rounded))}`;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

// ---------------------------------------------------------------- status

const STATUS: Record<VarianceStatus, { label: string; short: string; className: string; icon: IconName; hint: string }> = {
  SHORT: {
    label: "Short",
    short: "Short",
    className: "bg-danger-soft text-danger",
    icon: "arrowDown",
    hint: "Paid less into their DVA than the cash they collected on Bolt",
  },
  UNLINKED: {
    label: "Not linked",
    short: "Not linked",
    className: "bg-amber-400/15 text-amber-700 dark:text-amber-300",
    icon: "unlink",
    hint: "A Bolt driver we couldn't match to a driver account, so their cash isn't compared yet",
  },
  OVER: {
    label: "Overpaid",
    short: "Over",
    className: "bg-success-soft text-success",
    icon: "arrowUp",
    hint: "Paid more into their DVA than the cash they collected on Bolt",
  },
  NOT_ON_BOLT: {
    label: "No Bolt account",
    short: "No Bolt",
    className: "bg-subtle text-muted",
    icon: "info",
    hint: "Paid into their DVA, but no Bolt account is linked to them",
  },
  BALANCED: {
    label: "Balanced",
    short: "Balanced",
    className: "bg-brand-soft text-brand",
    icon: "check",
    hint: "Paid in what they collected (within the tolerance)",
  },
};

const FILTERS: Array<{ key: "ALL" | VarianceStatus; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "SHORT", label: "Short" },
  { key: "UNLINKED", label: "Not linked" },
  { key: "OVER", label: "Overpaid" },
  { key: "BALANCED", label: "Balanced" },
  { key: "NOT_ON_BOLT", label: "No Bolt account" },
];

function StatusChip({ status, compact = false }: { status: VarianceStatus; compact?: boolean }) {
  const config = STATUS[status];
  return (
    <span title={config.hint} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${config.className}`}>
      <Icon name={config.icon} className="size-3" />
      {compact ? config.short : config.label}
    </span>
  );
}

function Gap({ value, status, className = "" }: { value: number | null; status?: VarianceStatus; className?: string }) {
  if (value === null) return <span className={`text-muted ${className}`}>–</span>;
  const rounded = Math.round(value);
  // Within the tolerance it counts as balanced, so a leftover kobo or naira stays neutral.
  const tone = status === "BALANCED" || rounded === 0 ? "text-muted" : rounded < 0 ? "text-danger" : "text-success";
  return <span className={`font-semibold tabular-nums ${tone} ${className}`}>{signed(value)}</span>;
}

// ---------------------------------------------------------------- sync bar

const HISTORY_OPTIONS = [
  { days: 30, label: "The last month" },
  { days: 90, label: "The last 3 months" },
  { days: 180, label: "The last 6 months" },
  { days: 366, label: "The last year" },
];

/** Asks before calling Bolt, in plain words, with an optional "older rides" choice. */
function SyncDialog({ open, onClose, sync, pending, error, onConfirm }: {
  open: boolean;
  onClose: () => void;
  sync: SyncState;
  pending: boolean;
  error: string | null;
  onConfirm: (days?: number) => void;
}) {
  const [mode, setMode] = useState<"latest" | "history">("latest");
  const [days, setDays] = useState(30);
  const choice = (key: "latest" | "history", title: string, body: string) => (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${mode === key ? "border-brand bg-brand-soft/50" : "border-border hover:bg-subtle/60"}`}
    >
      <input type="radio" name="sync-mode" checked={mode === key} onChange={() => setMode(key)} className="mt-1 size-4 accent-[var(--brand)]" />
      <span className="min-w-0">
        <span className="block font-medium text-foreground">{title}</span>
        <span className="block text-xs">{body}</span>
      </span>
    </label>
  );

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={() => onConfirm(mode === "history" ? days : undefined)}
      title="Get the latest rides from Bolt?"
      confirmLabel="Yes, sync now"
      tone="primary"
      loading={pending}
      error={error}
    >
      <p>
        We&apos;ll connect to Bolt and copy over any new or updated rides, then refresh the figures on this page. Nothing is changed on Bolt, and no money moves.
      </p>
      <div className="space-y-2" role="radiogroup" aria-label="What to fetch">
        {choice(
          "latest",
          "Just the latest rides",
          sync.last_success_at
            ? `Recommended. Picks up what's new since the last sync (${formatRelative(sync.last_success_at)}). Takes a minute or two.`
            : "Recommended. Picks up the most recent rides. Takes a minute or two.",
        )}
        {choice("history", "Also fetch older rides", "Use this if past days look incomplete. It takes longer the further back you go.")}
        {mode === "history" && (
          <div className="pl-7">
            <Select label="How far back" value={String(days)} onChange={(event) => setDays(Number(event.target.value))}>
              {HISTORY_OPTIONS.map((option) => (
                <option key={option.days} value={String(option.days)}>{option.label}</option>
              ))}
            </Select>
          </div>
        )}
      </div>
      <p className="text-xs">It runs in the background, so you can keep working. Rides also sync on their own every {sync.interval_minutes} minutes.</p>
    </ConfirmDialog>
  );
}

function SyncBar({ sync, canSync, onSynced }: { sync: SyncState; canSync: boolean; onSynced: () => void }) {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const running = sync.last_run?.status === "RUNNING";
  const failed = sync.last_run?.status === "FAILED";
  const run = useMutation({
    mutationFn: (days?: number) => startSync(days),
    onSuccess: () => {
      setConfirming(false);
      toast.success("Sync started. The figures will refresh on their own when it's done.");
      onSynced();
    },
  });

  if (!sync.configured) {
    return (
      <Alert tone="info">
        <span className="flex items-start gap-2">
          <Icon name="link" className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong className="font-semibold">Bolt isn&apos;t connected yet.</strong> Once the Bolt Fleet API keys are added on the server, rides sync automatically
            every {sync.interval_minutes} minutes and this page fills in. DVA payments still show below.
          </span>
        </span>
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden
          className={`mt-1 inline-flex size-2.5 shrink-0 rounded-full ${running ? "animate-pulse bg-brand" : failed ? "bg-danger" : "bg-success"}`}
        />
        <div className="min-w-0 text-sm">
          {running ? (
            <p className="font-medium">Syncing with Bolt…</p>
          ) : sync.last_success_at ? (
            <p>
              <span className="font-medium">Bolt synced {formatRelative(sync.last_success_at)}</span>
              {sync.synced_through && <span className="text-muted"> · rides complete up to {when(sync.synced_through)}</span>}
            </p>
          ) : (
            <p className="font-medium">Not synced yet</p>
          )}
          {failed && sync.last_run?.error && (
            <p className="mt-0.5 text-xs text-danger [overflow-wrap:anywhere]" title={sync.last_run.error}>
              Last sync failed {formatRelative(sync.last_run.started_at)}: {sync.last_run.error}
            </p>
          )}
          {!failed && !running && <p className="text-xs text-muted">Syncs automatically every {sync.interval_minutes} minutes</p>}
        </div>
      </div>
      {canSync && (
        <Button variant="secondary" disabled={running} onClick={() => { run.reset(); setConfirming(true); }} className="shrink-0">
          <Icon name="refresh" className={`size-4 ${running ? "animate-spin" : ""}`} />
          {running ? "Syncing" : "Sync now"}
        </Button>
      )}
      {confirming && (
        <SyncDialog
          open
          onClose={() => setConfirming(false)}
          sync={sync}
          pending={run.isPending}
          error={run.error ? errorMessage(run.error, "We couldn't start the sync. Please try again in a minute.") : null}
          onConfirm={(days) => run.mutate(days)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- tiles

function Tile({ label, value, tone = "default", loading, children }: { label: string; value: string; tone?: "default" | "danger" | "success" | "brand"; loading: boolean; children?: ReactNode }) {
  const colour = tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : tone === "brand" ? "text-brand" : "";
  return (
    <div className="@container min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-card">
      <p className="text-xs font-medium uppercase leading-snug tracking-wide text-muted">{label}</p>
      {loading ? (
        <div className="mt-2 h-7 w-24 animate-pulse rounded bg-subtle" />
      ) : (
        <p className={`mt-1.5 truncate text-[clamp(1rem,12cqi,1.5rem)] font-semibold leading-tight tabular-nums ${colour}`} title={value}>
          {value}
        </p>
      )}
      {!loading && children && <div className="mt-1 text-xs text-muted">{children}</div>}
    </div>
  );
}

/** True when Bolt's export changed this driver's cash from what the ride fares said. */
function correctedCash(row: VarianceRow) {
  return row.cash_source !== undefined && row.cash_source !== "RIDES" && row.fare_cash !== undefined && Math.round(row.fare_cash) !== Math.round(row.bolt_cash);
}

const UPLOAD_HREF = "/configurations/bolt-reconciliations";

/** Says where the Bolt cash on screen came from, and how to correct it when it's ride fares. */
function CashSourceNote({ report }: { report: VarianceReport }) {
  const withExport = report.export_days ?? [];
  const missing = report.missing_export_days ?? [];
  const today = lagosToday();
  // Today isn't over, so there's no export for it yet: nothing to ask for.
  const missingPast = missing.filter((day) => day < today);
  const hasCash = report.totals.bolt_cash > 0;
  if (!hasCash || (withExport.length === 0 && missingPast.length === 0)) return null;
  const single = report.date_from === report.date_to;
  const days = (list: string[]) => (list.length === 1 ? periodWords(list[0], list[0]) : `${list.length} of these days`);

  if (missingPast.length === 0) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-success/30 bg-success-soft px-4 py-3 text-sm text-success">
        <Icon name="check" className="mt-0.5 size-4 shrink-0" />
        <span>
          Bolt cash is the <strong className="font-semibold">Collected cash</strong> from Bolt&apos;s Earnings per driver export
          {single ? " uploaded for this day" : " uploaded for each of these days"}.
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between dark:text-sky-100">
      <span className="flex items-start gap-2">
        <Icon name="info" className="mt-0.5 size-4 shrink-0" />
        <span>
          Bolt cash for {days(missingPast)} is ride fares, which can be more than a driver actually collected (for example when a rider used a Bolt promo), so
          some shortfalls may be too high. Upload Bolt&apos;s Earnings per driver export for {missingPast.length === 1 ? "that day" : "each day"} to use
          Bolt&apos;s <strong className="font-semibold">Collected cash</strong> and correct payment holds.
          {withExport.length > 0 && ` ${days(withExport)} already ${withExport.length === 1 ? "uses" : "use"} it.`}
        </span>
      </span>
      <Link
        href={UPLOAD_HREF}
        className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-current/30 px-3 py-2 text-xs font-semibold transition hover:bg-white/40 sm:self-auto dark:hover:bg-white/10"
      >
        Upload Bolt export
        <Icon name="arrowRight" className="size-3.5" />
      </Link>
    </div>
  );
}

function NetHero({ report, loading, onShow }: { report: VarianceReport | undefined; loading: boolean; onShow: (status: VarianceStatus) => void }) {
  const totals = report?.totals;
  const net = Math.round(totals?.net_variance ?? 0);
  const compared = (totals?.short ?? 0) + (totals?.over ?? 0) + (totals?.balanced ?? 0);
  const tone =
    !totals || compared === 0
      ? { box: "border-border bg-surface", text: "text-foreground", label: "Net variance" }
      : totals.short === 0 && totals.over === 0
        ? { box: "border-success/30 bg-success-soft", text: "text-success", label: "All balanced" }
        : net < 0
          ? { box: "border-danger/30 bg-danger-soft", text: "text-danger", label: "Net shortfall" }
          : { box: "border-success/30 bg-success-soft", text: "text-success", label: "Net overpaid" };
  return (
    <div className={`@container col-span-2 min-w-0 rounded-2xl border p-4 shadow-card sm:p-5 md:col-span-4 lg:col-span-1 lg:row-span-2 ${tone.box}`}>
      <p className={`text-xs font-semibold uppercase tracking-wide ${tone.text}`}>{tone.label}</p>
      {loading ? (
        <div className="mt-2 h-10 w-36 animate-pulse rounded bg-subtle" />
      ) : (
        <p className={`mt-1.5 text-[clamp(1.75rem,11cqi,2.5rem)] font-semibold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] ${tone.text}`}>{signed(net)}</p>
      )}
      <p className="mt-2 text-sm text-muted">Paid into DVAs minus cash collected on Bolt, for the {count.format(compared)} linked {compared === 1 ? "driver" : "drivers"} with activity.</p>
      {!loading && totals && (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-black/5 pt-3 text-sm dark:border-white/10">
            <div className="min-w-0">
              <dt className="text-xs text-muted">Bolt cash</dt>
              <dd className="font-semibold tabular-nums">{naira(totals.bolt_cash)}</dd>
              {totals.bolt_cash !== totals.compared_bolt_cash && (
                <dd className="text-xs text-muted tabular-nums">{naira(totals.compared_bolt_cash)} compared</dd>
              )}
            </div>
            <div className="min-w-0">
              {/* Every DVA payment in the period, so it matches the DVA transactions page. */}
              <dt className="text-xs text-muted">DVA received</dt>
              <dd className="font-semibold tabular-nums">{naira(totals.dva_amount)}</dd>
              {totals.dva_amount !== totals.compared_dva_amount && (
                <dd className="text-xs text-muted tabular-nums">{naira(totals.compared_dva_amount)} compared</dd>
              )}
            </div>
          </dl>
          {(totals.bolt_cash_unlinked > 0 || totals.dva_not_on_bolt > 0) && (
            <ul className="mt-3 space-y-1.5 border-t border-black/5 pt-3 text-xs text-muted dark:border-white/10">
              {totals.bolt_cash_unlinked > 0 && (
                <li>
                  <span className="font-medium text-foreground tabular-nums">{naira(totals.bolt_cash_unlinked)}</span> Bolt cash from{" "}
                  {count.format(totals.unlinked)} Bolt {totals.unlinked === 1 ? "driver" : "drivers"} not linked to us isn&apos;t compared.{" "}
                  <button type="button" onClick={() => onShow("UNLINKED")} className="font-medium text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                    Show them
                  </button>
                </li>
              )}
              {totals.dva_not_on_bolt > 0 && (
                <li>
                  <span className="font-medium text-foreground tabular-nums">{naira(totals.dva_not_on_bolt)}</span> paid in by{" "}
                  {count.format(totals.not_on_bolt)} {totals.not_on_bolt === 1 ? "driver" : "drivers"} with no Bolt account isn&apos;t compared.{" "}
                  <button type="button" onClick={() => onShow("NOT_ON_BOLT")} className="font-medium text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand">
                    Show them
                  </button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- link a Bolt driver

function LinkDialog({ driver, onClose, onDone }: { driver: { uuid: string; name: string; phone?: string | null; email?: string | null }; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [search, setSearch] = useState(driver.name.split(" ")[0] ?? "");
  const term = useDebounced(search);
  const candidates = useQuery({
    queryKey: queryKeys.boltVariance.candidates(term.trim()),
    queryFn: ({ signal }) => searchLinkCandidates(term, signal),
    placeholderData: keepPreviousData,
    ...CACHE.live,
  });
  const { confirm, dialog } = useConfirm();
  const update = useMutation({
    mutationFn: (input: { action: "LINK"; user_id: string } | { action: "IGNORE" }) => updateBoltDriver(driver.uuid, input),
    onSuccess: (result) => {
      toast.success(result.user ? `${driver.name} is now linked to ${result.user.name}.` : `${driver.name} is left out of the report.`);
      onDone();
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error, "Couldn't save the link.")),
  });

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-subtle/70 px-4 py-3 text-sm">
        <p className="font-medium">{driver.name} on Bolt</p>
        <p className="text-xs text-muted">{[driver.phone, driver.email].filter(Boolean).join(" · ") || "No contact details from Bolt"}</p>
      </div>
      <SearchInput value={search} onChange={setSearch} placeholder="Search our drivers by name, phone or plate" label="Search drivers" />
      <div className="max-h-[min(20rem,45dvh)] overflow-y-auto rounded-xl border border-border">
        {candidates.isLoading ? (
          <div role="status" aria-label="Loading drivers" className="animate-pulse divide-y divide-border">
            {[0, 1, 2].map((row) => <div key={row} className="h-14 bg-subtle/40" />)}
          </div>
        ) : candidates.isError ? (
          <div className="p-4"><Alert tone="error">{errorMessage(candidates.error, "Couldn't load drivers.")}</Alert></div>
        ) : (candidates.data ?? []).length === 0 ? (
          <EmptyState icon="user" title="No drivers found">Try another name or phone number.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {(candidates.data ?? []).map((person) => (
              <li key={person.user_id}>
                <button
                  type="button"
                  disabled={update.isPending}
                  onClick={() =>
                    confirm({
                      title: `Link ${driver.name} to ${person.name}?`,
                      confirmLabel: "Yes, link them",
                      tone: "primary",
                      body: (
                        <>
                          <p>
                            <strong className="text-foreground">{driver.name}</strong> on Bolt will be treated as our driver{" "}
                            <strong className="text-foreground">{person.name}</strong> (@{person.username}).
                          </p>
                          <p>Their Bolt cash will be compared with what {person.name} pays into their DVA, in the report and the daily email. You can change this later.</p>
                        </>
                      ),
                    }).then((ok) => ok && update.mutate({ action: "LINK", user_id: person.user_id }))
                  }
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-subtle/60 disabled:opacity-60"
                >
                  <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
                    {person.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{person.name}</span>
                    <span className="block truncate text-xs text-muted">
                      @{person.username}
                      {person.phone ? ` · ${person.phone}` : ""}
                      {person.vehicle_plate_number ? ` · ${person.vehicle_plate_number}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-brand">Link</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ModalActions>
        <Button variant="ghost" className="mr-auto" disabled={update.isPending} onClick={() =>
            confirm({
              title: `Leave ${driver.name} out of the report?`,
              confirmLabel: "Yes, leave them out",
              body: (
                <>
                  <p>Use this when {driver.name} isn&apos;t one of our drivers, so their Bolt cash isn&apos;t compared with any DVA.</p>
                  <p>You can link them to a driver later from the Bolt drivers tab.</p>
                </>
              ),
            }).then((ok) => ok && update.mutate({ action: "IGNORE" }))
          }>
          Not one of our drivers
        </Button>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
      </ModalActions>
      {dialog}
    </div>
  );
}

// ---------------------------------------------------------------- one driver's detail

function DriverDialog({
  row,
  range,
  isAdmin,
  onLink,
}: {
  row: VarianceRow;
  range: { dateFrom: string; dateTo: string };
  isAdmin: boolean;
  onLink: () => void;
}) {
  const rides = useQuery({
    queryKey: queryKeys.boltVariance.rides({ key: row.key, ...range }),
    queryFn: ({ signal }) => getDriverRides({ key: row.key, ...range }, signal),
    enabled: row.bolt_driver_uuids.length > 0,
    ...CACHE.list,
  });
  const cashRides = (rides.data ?? []).filter((ride) => ride.status === "finished" && ride.payment_method === "cash");
  const otherRides = (rides.data ?? []).length - cashRides.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={row.status} />
        <span className="text-sm text-muted">
          {[row.vehicle_plate_number, row.username ? `@${row.username}` : null, row.phone].filter(Boolean).join(" · ")}
        </span>
      </div>

      <dl className="grid gap-2 sm:grid-cols-3">
        {[
          {
            label: correctedCash(row) ? "Bolt cash collected" : "Bolt cash",
            value: naira(row.bolt_cash),
            sub: correctedCash(row)
              ? `From Bolt's export · fares ${naira(row.fare_cash ?? 0)}`
              : `${row.cash_rides} cash ${row.cash_rides === 1 ? "ride" : "rides"}`,
          },
          { label: "DVA paid", value: naira(row.dva_amount), sub: `${row.dva_transfers} ${row.dva_transfers === 1 ? "transfer" : "transfers"}` },
          { label: "Gap", value: row.variance === null ? "–" : signed(row.variance), sub: row.variance === null ? "Not compared" : "DVA − cash" },
        ].map((item, index) => (
          <div key={item.label} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 rounded-xl bg-subtle/70 px-3 py-2.5 sm:block sm:p-3">
            <dt className="text-xs text-muted">{item.label}</dt>
            <dd className={`col-start-2 row-span-2 row-start-1 text-right text-base font-semibold tabular-nums sm:mt-0.5 sm:truncate sm:text-left sm:text-lg ${index === 2 && row.variance !== null && row.status !== "BALANCED" ? (Math.round(row.variance) < 0 ? "text-danger" : Math.round(row.variance) > 0 ? "text-success" : "") : ""}`}>
              {item.value}
            </dd>
            <p className="text-xs text-muted sm:truncate">{item.sub}</p>
          </div>
        ))}
      </dl>

      {row.bolt_driver_uuids.length > 0 && (
        <Link
          href={`/rides/drivers/${encodeURIComponent(row.key)}?from=${range.dateFrom}&to=${range.dateTo}`}
          className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm font-medium transition hover:bg-subtle"
        >
          <span className="flex items-center gap-2">
            <Icon name="car" className="size-4 text-muted" />
            All their rides, routes and payments
          </span>
          <Icon name="chevronRight" className="size-4 shrink-0 text-muted" />
        </Link>
      )}

      {row.status === "UNLINKED" && (
        <Alert tone="info">
          <span className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>This Bolt driver isn&apos;t linked to a driver account, so their DVA payments can&apos;t be compared.</span>
            {isAdmin && (
              <Button onClick={onLink} className="shrink-0">
                <Icon name="link" className="size-4" />
                Link driver
              </Button>
            )}
          </span>
        </Alert>
      )}

      {row.days.length > 1 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">By day</h3>
          <ul className="divide-y divide-border rounded-xl border border-border sm:hidden">
            {row.days.map((day) => (
              <li key={day.day} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium">{dayLabel(day.day)}</span>
                  <span className="block text-xs text-muted tabular-nums">
                    Bolt {naira(day.bolt_cash)} · DVA {naira(day.dva_amount)}
                  </span>
                </span>
                <Gap value={day.variance} status={day.status} className="shrink-0" />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
            <table className="w-full whitespace-nowrap text-sm">
              <thead className="bg-subtle/70 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Day</th>
                  <th className="px-3 py-2 text-right font-medium">Bolt cash</th>
                  <th className="px-3 py-2 text-right font-medium">DVA</th>
                  <th className="px-3 py-2 text-right font-medium">Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {row.days.map((day) => (
                  <tr key={day.day}>
                    <td className="px-3 py-2">{dayLabel(day.day)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{naira(day.bolt_cash)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{naira(day.dva_amount)}</td>
                    <td className="px-3 py-2 text-right"><Gap value={day.variance} status={day.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {row.bolt_driver_uuids.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">
            Cash rides on Bolt
            {otherRides > 0 && <span className="font-normal text-muted"> · plus {otherRides} card, app or unfinished</span>}
          </h3>
          {rides.isLoading ? (
            <div className="h-24 animate-pulse rounded-xl bg-subtle" />
          ) : rides.isError ? (
            <Alert tone="error">{errorMessage(rides.error, "Couldn't load rides.")}</Alert>
          ) : cashRides.length === 0 ? (
            <p className="rounded-xl bg-subtle/60 px-4 py-3 text-sm text-muted">No finished cash rides in this period.</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border sm:max-h-64 sm:overflow-y-auto">
              {cashRides.map((ride) => (
                <li key={ride.order_reference} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block">{ride.finished_at ? when(ride.finished_at) : dayLabel(ride.ride_date)}</span>
                    <span className="block truncate text-xs text-muted">
                      {[ride.category_name, ride.distance_km != null ? `${ride.distance_km.toFixed(1)} km` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{naira(ride.price_total ?? 0)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Bolt drivers tab

const MATCH_LABEL: Record<BoltDriver["match_method"], string> = {
  NONE: "Not linked",
  EMAIL: "Matched by email",
  LOTGRIDS_EMAIL: "Matched by LotGrids email",
  PHONE: "Matched by phone",
  MANUAL: "Linked by an admin",
};

function BoltDriversTab({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"ALL" | "UNLINKED" | "LINKED" | "IGNORED">("ALL");
  const [linking, setLinking] = useState<BoltDriver | null>(null);
  const { confirm: confirmReset, dialog: resetDialog } = useConfirm();
  const drivers = useQuery({ queryKey: queryKeys.boltVariance.drivers, queryFn: ({ signal }) => listBoltDrivers(signal), ...CACHE.list });
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.boltVariance.all });
  const reset = useMutation({
    mutationFn: (driver: BoltDriver) => updateBoltDriver(driver.uuid, { action: "AUTO" }),
    onSuccess: (result) => {
      toast.success(result.user ? `Matched automatically to ${result.user.name}.` : "Back to automatic matching; no match found yet.");
      refresh();
    },
    onError: (error) => toast.error(errorMessage(error, "Couldn't reset the link.")),
  });

  const all = drivers.data ?? [];
  const counts = {
    ALL: all.length,
    UNLINKED: all.filter((d) => !d.user && !d.ignored).length,
    LINKED: all.filter((d) => d.user).length,
    IGNORED: all.filter((d) => d.ignored).length,
  };
  const term = search.trim().toLowerCase();
  const visible = all
    .filter((d) => (filter === "ALL" ? true : filter === "UNLINKED" ? !d.user && !d.ignored : filter === "LINKED" ? !!d.user : d.ignored))
    .filter((d) => !term || [d.name, d.email ?? "", d.phone ?? "", d.user?.name ?? "", d.user?.username ?? ""].some((text) => text.toLowerCase().includes(term)));

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      {resetDialog}
      <div className="flex flex-col gap-3 border-b border-border p-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(["ALL", "UNLINKED", "LINKED", "IGNORED"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${filter === key ? "border-brand bg-brand-soft text-brand" : "border-border text-muted hover:text-foreground"}`}
            >
              {{ ALL: "All", UNLINKED: "Not linked", LINKED: "Linked", IGNORED: "Not ours" }[key]} <span className="tabular-nums">{counts[key]}</span>
            </button>
          ))}
        </div>
        <div className="xl:w-72 xl:shrink-0">
          <SearchInput value={search} onChange={setSearch} placeholder="Search Bolt drivers" label="Search Bolt drivers" />
        </div>
      </div>
      {drivers.isLoading ? (
        <div role="status" aria-label="Loading" className="animate-pulse divide-y divide-border">
          {[0, 1, 2, 3].map((row) => <div key={row} className="h-16 bg-subtle/40" />)}
        </div>
      ) : drivers.isError ? (
        <ErrorState message={errorMessage(drivers.error, "Couldn't load Bolt drivers.")} onRetry={() => drivers.refetch()} />
      ) : visible.length === 0 ? (
        <EmptyState icon="car" title={all.length === 0 ? "No Bolt drivers yet" : "No drivers match"}>
          {all.length === 0 ? "Drivers appear here after the first sync with Bolt." : "Try a different filter or search."}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {visible.map((driver) => (
            <li key={driver.uuid} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-semibold text-muted">
                  {driver.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium [overflow-wrap:anywhere]">{driver.name}</p>
                  <p className="truncate text-xs text-muted">{[driver.phone, driver.email].filter(Boolean).join(" · ") || "No contact details"}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-2 pl-12 sm:w-[22rem] sm:shrink-0 sm:justify-end sm:pl-0">
                <Icon name={driver.user ? "link" : "unlink"} className={`size-4 shrink-0 ${driver.user ? "text-brand" : "text-muted"}`} />
                <div className="min-w-0 flex-1 sm:text-right">
                  {driver.user ? (
                    <>
                      <p className="text-sm font-medium [overflow-wrap:anywhere] sm:truncate">{driver.user.name}</p>
                      <p className="text-xs text-muted sm:truncate">{MATCH_LABEL[driver.match_method]}</p>
                    </>
                  ) : (
                    <p className="text-sm text-muted">{driver.ignored ? "Not one of our drivers" : "Not linked"}</p>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex shrink-0 gap-1">
                    <Button variant="secondary" onClick={() => setLinking(driver)}>
                      {driver.user ? "Change" : "Link"}
                    </Button>
                    {driver.match_method === "MANUAL" && (
                      <Button variant="ghost" loading={reset.isPending && reset.variables?.uuid === driver.uuid} onClick={() =>
                          confirmReset({
                            title: "Go back to automatic matching?",
                            confirmLabel: "Yes, match automatically",
                            tone: "primary",
                            body: (
                              <>
                                <p>We&apos;ll forget the driver someone picked by hand for <strong className="text-foreground">{driver.name}</strong>.</p>
                                <p>From now on they&apos;re matched to our drivers by email or phone number, which may leave them unlinked.</p>
                              </>
                            ),
                          }).then((ok) => ok && reset.mutate(driver))
                        }
                        title="Forget this choice and match by email or phone again">
                        Auto
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={linking !== null} onClose={() => setLinking(null)} title="Link a Bolt driver" size="lg">
        {linking && <LinkDialog driver={linking} onClose={() => setLinking(null)} onDone={refresh} />}
      </Modal>
    </section>
  );
}

// ---------------------------------------------------------------- page

export function BoltVariancePage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const url = useUrlState();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<VarianceRow | null>(null);
  const [linking, setLinking] = useState<VarianceRow | null>(null);

  const today = lagosToday();
  const yesterday = addDays(today, -1);
  const viewParam = url.get("view");
  const view = viewParam === "drivers" || viewParam === "companies" ? viewParam : "variance";
  const company = companyFromParam(url.get("company"));
  const statusParam = url.get("status");
  const status = (FILTERS.some((f) => f.key === statusParam) ? statusParam : "ALL") as "ALL" | VarianceStatus;
  const fromParam = url.get("from");
  const toParam = url.get("to");
  const valid = isDate(fromParam) && isDate(toParam) && fromParam <= toParam && toParam <= today && spanDays(fromParam, toParam) <= MAX_RANGE_DAYS;
  const dateFrom = valid ? fromParam : yesterday;
  const dateTo = valid ? toParam : yesterday;
  const range = { dateFrom, dateTo, company };
  const span = spanDays(dateFrom, dateTo);

  const query = useQuery({
    queryKey: queryKeys.boltVariance.report(range),
    queryFn: ({ signal }) => getVariance(range, signal),
    enabled: isStaff && view === "variance",
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    // Poll while a sync runs, so the figures update when it lands.
    refetchInterval: (q) => (q.state.data?.sync.last_run?.status === "RUNNING" ? 4_000 : false),
    ...CACHE.live,
  });
  const report = query.data;

  const rows = useMemo(() => report?.rows ?? [], [report]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows
      .filter((row) => status === "ALL" || row.status === status)
      .filter((row) => !term || [row.name, row.username ?? "", row.phone ?? "", row.vehicle_plate_number ?? ""].some((text) => text.toLowerCase().includes(term)));
  }, [rows, search, status]);

  const { confirm, dialog } = useConfirm();
  const download = useMutation({
    mutationFn: (format: "xlsx" | "csv") => exportVariance({ ...range, format }),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
  });

  if (!isStaff) return <AccessDenied />;
  if (query.error instanceof ApiError && query.error.status === 403) return <AccessDenied />;

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.boltVariance.all });
  const goTo = (next: { from: string; to: string }) => {
    const isDefault = next.from === yesterday && next.to === yesterday;
    url.set({ from: isDefault ? null : next.from, to: isDefault ? null : next.to });
  };
  const previous = { from: addDays(dateFrom, -span), to: addDays(dateTo, -span) };
  const next = { from: addDays(dateFrom, span), to: addDays(dateTo, span) };
  const canGoNext = next.to <= today;
  const totals = report?.totals;
  const loading = query.isPending;
  const stale = query.isPlaceholderData;
  const counts: Record<string, number> = { ALL: rows.length };
  rows.forEach((row) => (counts[row.status] = (counts[row.status] ?? 0) + 1));

  return (
    <div>
      <ConfigPageHeader
        showBackLink={false}
        icon="fileCheck"
        title="Bolt vs DVA"
        description="The cash each driver collected on Bolt, compared with what they paid into their DVA. Synced from Bolt automatically; emailed every morning at 5:00 AM."
        actions={
          view === "variance" ? (
            <>
              <Link
                href="/configurations/bolt-variance-report"
                className="inline-flex h-10 items-center whitespace-nowrap justify-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium transition hover:bg-subtle pointer-coarse:h-11"
              >
                <Icon name="mail" className="size-4" />
                <span className="sm:hidden">Email</span>
                <span className="hidden sm:inline">Email settings</span>
              </Link>
              <Button variant="secondary" disabled={!report || rows.length === 0} loading={download.isPending && download.variables === "csv"} onClick={() => confirm(downloadConfirm({ format: "csv", what: <>the Bolt vs DVA report for <strong className="text-foreground">{periodWords(dateFrom, dateTo)}</strong></>, action: () => download.mutateAsync("csv") }))}>
                CSV
              </Button>
              <Button disabled={!report || rows.length === 0} loading={download.isPending && download.variables === "xlsx"} onClick={() => confirm(downloadConfirm({ format: "xlsx", what: <>the Bolt vs DVA report for <strong className="text-foreground">{periodWords(dateFrom, dateTo)}</strong></>, action: () => download.mutateAsync("xlsx") }))}>
                <Icon name="download" className="size-4" />
                Excel
              </Button>
{dialog}            </>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
      <div role="tablist" aria-label="View" className="grid w-full grid-cols-3 gap-1 rounded-xl border border-border bg-subtle/60 p-1 sm:inline-grid sm:w-auto">
        {(["variance", "drivers", "companies"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => url.set({ view: key === "variance" ? null : key })}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition pointer-coarse:py-2.5 ${view === key ? "bg-surface text-foreground shadow-card" : "text-muted hover:text-foreground"}`}
          >
            {key === "variance" ? "Variance" : key === "drivers" ? "Bolt drivers" : "Companies"}
          </button>
        ))}
      </div>
        {view === "variance" && (
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end md:ml-auto">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Previous period"
              onClick={() => goTo(previous)}
              className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted shadow-card transition hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Icon name="arrowLeft" className="size-4" />
            </button>
            <DateRangePicker
              from={dateFrom}
              to={dateTo}
              onApply={goTo}
              allowAll={false}
              presets={PRESETS}
              maxDate={today}
              maxDays={MAX_RANGE_DAYS}
              title={dateFrom === dateTo ? (dateFrom === yesterday ? "Yesterday" : dateFrom === today ? "Today so far" : undefined) : undefined}
              className="min-w-0 flex-1 sm:w-80 sm:flex-none"
            />
            <button
              type="button"
              aria-label="Next period"
              disabled={!canGoNext}
              onClick={() => goTo(next)}
              className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted shadow-card transition hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon name="arrowRight" className="size-4" />
            </button>
          </div>
            <CompanyPicker value={company} onChange={(next) => url.set({ company: next === undefined ? null : String(next) })} className="sm:w-64" />
          </div>
        )}
      </div>

      {view === "companies" ? (
        <CompaniesPanel isAdmin={isAdmin} />
      ) : view === "drivers" ? (
        <BoltDriversTab isAdmin={isAdmin} />
      ) : query.isError && !report ? (
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={errorMessage(query.error, "Something went wrong.")} onRetry={() => query.refetch()} />
        </div>
      ) : (
        <div className="space-y-5">
          {report && <SyncBar sync={report.sync} canSync={isAdmin} onSynced={refresh} />}


          {report && <CashSourceNote report={report} />}

          {report?.stale_warning && report.sync.configured && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
              <Icon name="alertTriangle" className="mt-0.5 size-4 shrink-0" />
              <span>{report.stale_warning}</span>
            </div>
          )}

          <div className={`space-y-5 transition-opacity ${stale ? "opacity-60" : ""}`} aria-busy={loading || stale}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-[1.4fr_1fr_1fr] lg:grid-rows-2">
              <NetHero
                report={report}
                loading={loading}
                onShow={(next) => {
                  url.set({ status: next });
                  document.getElementById("variance-drivers")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              />
              <Tile label="Shortfall" value={naira(totals?.shortfall ?? 0)} tone={(totals?.short ?? 0) > 0 ? "danger" : "default"} loading={loading}>
                {count.format(totals?.short ?? 0)} {totals?.short === 1 ? "driver" : "drivers"} paid in less
              </Tile>
              <Tile label="Overpaid" value={naira(totals?.overage ?? 0)} tone={(totals?.over ?? 0) > 0 ? "success" : "default"} loading={loading}>
                {count.format(totals?.over ?? 0)} {totals?.over === 1 ? "driver" : "drivers"} paid in more
              </Tile>
              <Tile label="Cash rides" value={count.format(totals?.cash_rides ?? 0)} loading={loading}>
                of {count.format(totals?.finished_rides ?? 0)} finished · {naira(totals?.bolt_earnings ?? 0)} fares
              </Tile>
              <Tile label="Not linked" value={naira(totals?.bolt_cash_unlinked ?? 0)} tone={(totals?.unlinked ?? 0) > 0 ? "brand" : "default"} loading={loading}>
                {count.format(totals?.unlinked ?? 0)} Bolt {totals?.unlinked === 1 ? "driver" : "drivers"} not compared
              </Tile>
            </div>

            <section id="variance-drivers" className="scroll-mt-4 overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
              <div className="flex flex-col gap-3 border-b border-border p-4 xl:flex-row xl:items-center xl:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {FILTERS.map((filter) => {
                    const active = status === filter.key;
                    const n = counts[filter.key] ?? 0;
                    if (filter.key !== "ALL" && n === 0 && !active) return null;
                    return (
                      <button
                        key={filter.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => url.set({ status: filter.key === "ALL" ? null : filter.key })}
                        className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${active ? "border-brand bg-brand-soft text-brand" : "border-border text-muted hover:text-foreground"}`}
                      >
                        {filter.label} <span className="tabular-nums">{n}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="xl:w-72 xl:shrink-0">
                  <SearchInput value={search} onChange={setSearch} placeholder="Name, phone or plate" label="Search drivers" />
                </div>
              </div>

              {loading ? (
                <div role="status" aria-label="Loading" className="animate-pulse divide-y divide-border">
                  {[0, 1, 2, 3, 4].map((row) => <div key={row} className="h-16 bg-subtle/40" />)}
                </div>
              ) : visible.length === 0 ? (
                rows.length === 0 ? (
                  <EmptyState icon="fileCheck" title="Nothing to compare">
                    No cash rides on Bolt and no DVA payments {dateFrom === dateTo ? `on ${dayLabel(dateFrom)}` : "in this period"}.
                  </EmptyState>
                ) : (
                  <EmptyState icon="search" title="No drivers match" action={<Button variant="secondary" onClick={() => { setSearch(""); url.set({ status: null }); }}>Clear filters</Button>}>
                    Try a different search or status.
                  </EmptyState>
                )
              ) : (
                <>
                  {/* Desktop table */}
                  <table className="hidden w-full text-sm md:table">
                    <thead className="whitespace-nowrap bg-subtle/70 text-xs uppercase text-muted">
                      <tr>
                        <th className="px-5 py-3 text-left font-semibold">Driver</th>
                        <th className="px-3 py-3 text-left font-semibold">Status</th>
                        <th className="px-3 py-3 text-right font-semibold">Cash rides</th>
                        <th className="px-3 py-3 text-right font-semibold">Bolt cash</th>
                        <th className="px-3 py-3 text-right font-semibold">DVA paid</th>
                        <th className="px-5 py-3 text-right font-semibold">Gap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {visible.map((row) => (
                        <tr
                          key={row.key}
                          tabIndex={0}
                          onClick={() => setSelected(row)}
                          onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), setSelected(row))}
                          className="cursor-pointer transition hover:bg-subtle/50 focus-visible:bg-subtle/60 focus-visible:outline-none"
                        >
                          <td className="px-5 py-3">
                            <p className="font-medium">{row.name}</p>
                            <p className="text-xs text-muted">{[row.vehicle_plate_number, row.username ? `@${row.username}` : row.phone].filter(Boolean).join(" · ") || "Bolt only"}</p>
                          </td>
                          <td className="px-3 py-3"><StatusChip status={row.status} /></td>
                          <td className="px-3 py-3 text-right tabular-nums text-muted">{row.cash_rides}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {naira(row.bolt_cash)}
                            {correctedCash(row) && (
                              <span className="block text-xs text-muted" title="Bolt's Collected cash, from the uploaded export">
                                fares {naira(row.fare_cash ?? 0)}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">{naira(row.dva_amount)}</td>
                          <td className="px-5 py-3 text-right"><Gap value={row.variance} status={row.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Phone cards */}
                  <ul className="divide-y divide-border md:hidden">
                    {visible.map((row) => (
                      <li key={row.key}>
                        <button type="button" onClick={() => setSelected(row)} className="w-full px-4 py-3.5 text-left transition active:bg-subtle/60">
                          <span className="flex items-start justify-between gap-3">
                            <span className="min-w-0">
                              <span className="block text-sm font-medium [overflow-wrap:anywhere]">{row.name}</span>
                              <span className="block truncate text-xs text-muted">{row.vehicle_plate_number ?? row.phone ?? "Bolt only"}</span>
                            </span>
                            <StatusChip status={row.status} compact />
                          </span>
                          <span className="mt-2 grid grid-cols-3 gap-2 text-xs">
                            <span>
                              <span className="block text-muted">Bolt cash</span>
                              <span className="font-medium tabular-nums">{naira(row.bolt_cash)}</span>
                              {correctedCash(row) && <span className="block text-muted tabular-nums">fares {naira(row.fare_cash ?? 0)}</span>}
                            </span>
                            <span><span className="block text-muted">DVA</span><span className="font-medium tabular-nums">{naira(row.dva_amount)}</span></span>
                            <span className="text-right"><span className="block text-muted">Gap</span><Gap value={row.variance} status={row.status} /></span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {report && (
              <p className="flex items-start gap-2 px-1 text-xs text-muted">
                <Icon name="info" className="mt-px size-3.5 shrink-0" />
                <span>
                  Bolt cash is the fare of every finished Bolt ride paid in cash, by the Lagos day it finished. A gap within {naira(report.tolerance, 2)} counts as balanced.
                  Figures generated {formatDateTime(report.generated_at)}.
                </span>
              </p>
            )}
          </div>
        </div>
      )}

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={selected?.name ?? "Driver"} size="lg">
        {selected && (
          <DriverDialog
            row={selected}
            range={range}
            isAdmin={isAdmin}
            onLink={() => {
              setLinking(selected);
              setSelected(null);
            }}
          />
        )}
      </Modal>

      <Modal open={linking !== null} onClose={() => setLinking(null)} title="Link a Bolt driver" size="lg">
        {linking && (
          <LinkDialog
            driver={{ uuid: linking.bolt_driver_uuids[0], name: linking.name, phone: linking.phone }}
            onClose={() => setLinking(null)}
            onDone={refresh}
          />
        )}
      </Modal>
    </div>
  );
}
