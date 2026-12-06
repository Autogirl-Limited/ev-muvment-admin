"use client";

import { useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput } from "@/components/dashboard/screen-kit";
import { Avatar, DriverLink } from "@/components/people/people-parts";
import { Button } from "@/components/ui/button";
import { dateLabel, lagosToday } from "@/components/ui/date-range-picker";
import { ApiError } from "@/lib/api/browser";
import { getLeaderboard, type Leaderboard, type LeaderboardEntry, type LeaderboardMetric } from "@/lib/api/leaderboard";
import { downloadBlob, toCsv, type Cell } from "@/lib/export/spreadsheet";
import { formatDateTime, formatRelative, fullName, naira } from "@/lib/format";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

// ---------------------------------------------------------------- metrics

interface MetricConfig {
  label: string;
  short: string;
  /** Reads after "ranked by". */
  phrase: string;
  hint: string;
  value: (entry: LeaderboardEntry) => number | null;
  format: (value: number) => string;
}

const count = new Intl.NumberFormat("en-NG");
const hoursFormat = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 1 });

const METRICS: Record<LeaderboardMetric, MetricConfig> = {
  PAYMENTS: {
    label: "DVA payments",
    short: "Payments",
    phrase: "number of DVA payments",
    hint: "Number of transfers received into the driver's DVA",
    value: (entry) => entry.payment_count,
    format: (value) => count.format(value),
  },
  TOTAL_EARNED: {
    label: "Total earned",
    short: "Earned",
    phrase: "total earned",
    hint: "Naira received into the driver's DVA",
    value: (entry) => entry.total_earned,
    format: (value) => naira(value),
  },
  EARNINGS_PER_HOUR: {
    label: "Earnings / hour",
    short: "Per hour",
    phrase: "earnings per hour",
    hint: "Naira received on shift days ÷ hours on shift (pick-up start to drop-off submit)",
    value: (entry) => entry.earnings_per_hour,
    format: (value) => `${naira(value)}/h`,
  },
};

const METRIC_ORDER: LeaderboardMetric[] = ["PAYMENTS", "TOTAL_EARNED", "EARNINGS_PER_HOUR"];

function isMetric(value: string): value is LeaderboardMetric {
  return (METRIC_ORDER as string[]).includes(value);
}

// ---------------------------------------------------------------- weeks (Monday to Sunday, Lagos)

function addDays(dateText: string, days: number) {
  const [year, month, day] = dateText.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10);
}

function mondayOf(dateText: string) {
  const [year, month, day] = dateText.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay(); // 0 = Sunday
  return addDays(dateText, -((weekday + 6) % 7));
}

function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function shortDate(dateText: string) {
  return new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${dateText}T00:00:00Z`));
}

function weekLabel(from: string, to: string) {
  return from.slice(0, 4) === to.slice(0, 4) ? `${shortDate(from)} – ${dateLabel(to)}` : `${dateLabel(from)} – ${dateLabel(to)}`;
}

// ---------------------------------------------------------------- small parts

function changePercent(current: number, previous: number) {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

function Trend({ current, previous }: { current: number; previous: number }) {
  const change = changePercent(current, previous);
  if (change === null) return <p className="mt-1 text-xs text-muted">No data last week</p>;
  const up = change >= 0;
  return (
    <p className={`mt-1 inline-flex items-center gap-1 text-xs font-medium ${up ? "text-success" : "text-danger"}`}>
      <Icon name={up ? "arrowUp" : "arrowDown"} className="size-3.5" />
      {Math.abs(change).toFixed(change !== 0 && Math.abs(change) < 10 ? 1 : 0)}%
      <span className="font-normal text-muted">vs previous week</span>
    </p>
  );
}

function StatCard({ label, value, loading, children }: { label: string; value: string; loading: boolean; children?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-card">
      <p className="text-xs font-medium uppercase leading-snug tracking-wide text-muted">{label}</p>
      {loading ? (
        <div className="mt-2 h-7 w-24 animate-pulse rounded bg-subtle" />
      ) : (
        <p className="mt-1.5 truncate text-xl font-semibold tabular-nums sm:text-2xl" title={value}>
          {value}
        </p>
      )}
      {!loading && children}
    </div>
  );
}

const MEDALS = [
  "bg-amber-400/20 text-amber-700 ring-amber-400/50 dark:text-amber-300",
  "bg-zinc-400/20 text-zinc-600 ring-zinc-400/50 dark:text-zinc-300",
  "bg-orange-500/15 text-orange-700 ring-orange-500/40 dark:text-orange-300",
];

function RankBadge({ rank, size = "sm" }: { rank: number | null; size?: "sm" | "lg" }) {
  const dimension = size === "lg" ? "size-10 text-base" : "size-8 text-sm";
  if (rank === null) {
    return (
      <span title="Not ranked on this metric yet" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-subtle font-semibold text-muted ${dimension}`}>
        –
      </span>
    );
  }
  const medal = rank <= 3 ? MEDALS[rank - 1] : "bg-subtle text-foreground ring-transparent";
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums ring-1 ${medal} ${dimension}`}>
      <span className="sr-only">Rank </span>
      {rank}
    </span>
  );
}

function Movement({ entry }: { entry: LeaderboardEntry }) {
  if (entry.rank === null) return null;
  if (entry.previous_rank === null) {
    return <span className="rounded-full bg-brand-soft px-1.5 py-px text-[0.65rem] font-semibold uppercase tracking-wide text-brand">New</span>;
  }
  const change = entry.rank_change ?? 0;
  if (change === 0) {
    return (
      <span title={`Same as last week (#${entry.previous_rank})`} className="text-xs text-muted">
        <span aria-hidden>–</span>
        <span className="sr-only">No change</span>
      </span>
    );
  }
  const up = change > 0;
  return (
    <span
      title={`${up ? "Up" : "Down"} ${Math.abs(change)} from #${entry.previous_rank} last week`}
      className={`inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums ${up ? "text-success" : "text-danger"}`}
    >
      <Icon name={up ? "arrowUp" : "arrowDown"} className="size-3" />
      {Math.abs(change)}
      <span className="sr-only">{up ? " places up" : " places down"}</span>
    </span>
  );
}

function ShareBar({ value, max }: { value: number | null; max: number }) {
  const width = value && max > 0 ? Math.max(3, Math.round((value / max) * 100)) : 0;
  return (
    <div aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
      <div className="h-full rounded-full bg-brand transition-[width] duration-500 ease-out" style={{ width: `${width}%` }} />
    </div>
  );
}

function hours(value: number) {
  return `${hoursFormat.format(value)} h`;
}

// ---------------------------------------------------------------- podium

function Podium({ entries, metric }: { entries: LeaderboardEntry[]; metric: LeaderboardMetric }) {
  const config = METRICS[metric];
  // Visual order on wider screens: 2nd, 1st, 3rd. On phones, a plain 1-2-3 stack.
  const placement = ["sm:order-2 sm:-translate-y-3", "sm:order-1", "sm:order-3"];
  return (
    <section aria-label="Top three drivers" className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end sm:pt-3">
      {entries.slice(0, 3).map((entry, index) => {
        const value = config.value(entry);
        const first = index === 0;
        return (
          <article
            key={entry.user_id}
            className={`relative flex min-w-0 items-center gap-3 overflow-hidden rounded-2xl border bg-surface p-4 shadow-card transition sm:flex-col sm:gap-2 sm:p-5 sm:text-center ${placement[index]} ${
              first ? "border-amber-400/60" : "border-border"
            }`}
          >
            {first && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-amber-400/15 to-transparent" />}
            <RankBadge rank={entry.rank} size="lg" />
            <span className="hidden sm:block">
              <Avatar person={entry} size="md" />
            </span>
            <div className="min-w-0 flex-1 sm:w-full">
              <DriverLink id={entry.user_id} className="block truncate font-semibold">
                {fullName(entry)}
              </DriverLink>
              <p className="truncate text-xs text-muted">{entry.vehicle_plate_number ?? "No vehicle assigned"}</p>
            </div>
            <div className="shrink-0 text-right sm:mt-1 sm:text-center">
              <p className={`font-semibold tabular-nums ${first ? "text-lg sm:text-2xl" : "text-base sm:text-xl"}`}>{value === null ? "–" : config.format(value)}</p>
              <div className="mt-0.5 flex items-center justify-end gap-1.5 sm:justify-center">
                <Movement entry={entry} />
              </div>
            </div>
          </article>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------- ranking list

const GRID = "lg:grid-cols-[4.5rem_minmax(12rem,1.6fr)_repeat(3,minmax(7rem,1fr))_minmax(6rem,0.8fr)_minmax(5.5rem,0.7fr)]";

function SortHeader({ metric, active, onSelect, className = "" }: { metric: LeaderboardMetric; active: boolean; onSelect: (metric: LeaderboardMetric) => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(metric)}
      aria-pressed={active}
      title={METRICS[metric].hint}
      className={`inline-flex items-center justify-end gap-1 rounded-md text-right uppercase tracking-wide transition hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand ${
        active ? "text-brand" : ""
      } ${className}`}
    >
      {METRICS[metric].short}
      <Icon name="arrowDown" className={`size-3 ${active ? "opacity-100" : "opacity-0"}`} />
    </button>
  );
}

function MetricCell({ active, value, max, children }: { active: boolean; value: number | null; max: number; children: ReactNode }) {
  return (
    <div className={`min-w-0 text-right tabular-nums ${active ? "font-semibold text-foreground" : "text-muted"}`}>
      {children}
      {active && (
        <div className="mt-1.5 ml-auto max-w-28">
          <ShareBar value={value} max={max} />
        </div>
      )}
    </div>
  );
}

function RankingRow({ entry, metric, max }: { entry: LeaderboardEntry; metric: LeaderboardMetric; max: number }) {
  const config = METRICS[metric];
  const value = config.value(entry);
  return (
    <li className={`group px-4 py-3.5 transition hover:bg-subtle/50 lg:grid lg:items-center lg:gap-4 lg:px-5 ${GRID}`}>
      {/* Rank + movement */}
      <div className="hidden items-center gap-2 lg:flex">
        <RankBadge rank={entry.rank} />
        <Movement entry={entry} />
      </div>

      {/* Driver: on phones this row also carries the rank and the metric being ranked */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex w-9 shrink-0 flex-col items-center gap-0.5 lg:hidden">
          <RankBadge rank={entry.rank} />
          <Movement entry={entry} />
        </div>
        <Avatar person={entry} />
        <div className="min-w-0 flex-1">
          <DriverLink id={entry.user_id} className="block truncate text-sm font-medium">
            {fullName(entry)}
          </DriverLink>
          <p className="truncate text-xs text-muted">
            {entry.vehicle_plate_number ?? "No vehicle"}
            {entry.last_payment_at && (
              <span title={formatDateTime(entry.last_payment_at)}> · paid {formatRelative(entry.last_payment_at).toLowerCase()}</span>
            )}
          </p>
        </div>
        <div className="shrink-0 text-right lg:hidden">
          <p className="text-base font-semibold tabular-nums">{value === null ? "–" : config.format(value)}</p>
          <p className="text-[0.7rem] text-muted">{config.short.toLowerCase()}</p>
        </div>
      </div>

      {/* Phones: a relative bar and the other numbers as compact facts */}
      <div className="mt-3 pl-12 lg:hidden">
        <ShareBar value={value} max={max} />
        <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs min-[420px]:grid-cols-4">
          {METRIC_ORDER.filter((m) => m !== metric).map((m) => {
            const other = METRICS[m].value(entry);
            return (
              <div key={m} className="min-w-0">
                <dt className="text-muted">{METRICS[m].short}</dt>
                <dd className="truncate font-medium tabular-nums">{other === null ? "–" : METRICS[m].format(other)}</dd>
              </div>
            );
          })}
          <div className="min-w-0">
            <dt className="text-muted">Hours</dt>
            <dd className="font-medium tabular-nums">{hours(entry.hours_worked)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">Active days</dt>
            <dd className="font-medium tabular-nums">{entry.active_days}</dd>
          </div>
        </dl>
      </div>

      {/* Desktop columns */}
      <div className="hidden lg:contents">
        <MetricCell active={metric === "PAYMENTS"} value={entry.payment_count} max={max}>
          <span className="text-sm">{count.format(entry.payment_count)}</span>
          {metric !== "PAYMENTS" && entry.payment_count > 0 && <span className="block text-xs">avg {naira(entry.average_payment)}</span>}
        </MetricCell>
        <MetricCell active={metric === "TOTAL_EARNED"} value={entry.total_earned} max={max}>
          <span className="text-sm">{naira(entry.total_earned)}</span>
          {metric === "PAYMENTS" && entry.payment_count > 0 && <span className="block text-xs text-muted">avg {naira(entry.average_payment)}</span>}
        </MetricCell>
        <MetricCell active={metric === "EARNINGS_PER_HOUR"} value={entry.earnings_per_hour} max={max}>
          <span className="text-sm" title={entry.earnings_per_hour === null ? "Needs at least 1 hour of recorded shifts" : undefined}>
            {entry.earnings_per_hour === null ? "–" : `${naira(entry.earnings_per_hour)}/h`}
          </span>
        </MetricCell>
        <div className="text-right text-sm tabular-nums text-muted">
          {hours(entry.hours_worked)}
          <span className="block text-xs">{entry.shift_days} {entry.shift_days === 1 ? "shift" : "shifts"}</span>
        </div>
        <div className="text-right text-sm tabular-nums text-muted">{entry.active_days}</div>
      </div>
    </li>
  );
}

function RankingSkeleton() {
  return (
    <ul role="status" aria-label="Loading leaderboard" className="animate-pulse divide-y divide-border">
      {Array.from({ length: 6 }).map((_, index) => (
        <li key={index} className="flex items-center gap-3 px-4 py-4 lg:px-5">
          <div className="size-8 shrink-0 rounded-full bg-subtle" />
          <div className="size-9 shrink-0 rounded-full bg-subtle" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-40 max-w-full rounded bg-subtle" />
            <div className="h-3 w-24 rounded bg-subtle" />
          </div>
          <div className="h-5 w-20 rounded bg-subtle" />
          <div className="hidden h-5 w-20 rounded bg-subtle lg:block" />
          <div className="hidden h-5 w-20 rounded bg-subtle lg:block" />
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- export

function exportBoard(board: Leaderboard) {
  const header = ["Rank", "Previous rank", "Driver", "Username", "Vehicle", "DVA payments", "Total earned (NGN)", "Average payment (NGN)", "Hours on shift", "Shifts", "Earnings per hour (NGN)", "Active days", "Last payment"];
  const rows: Cell[][] = board.entries.map((entry) => [
    { kind: "number", value: entry.rank, format: "integer" },
    { kind: "number", value: entry.previous_rank, format: "integer" },
    { kind: "text", value: fullName(entry) },
    { kind: "text", value: entry.username },
    { kind: "text", value: entry.vehicle_plate_number },
    { kind: "number", value: entry.payment_count, format: "integer" },
    { kind: "number", value: entry.total_earned, format: "money" },
    { kind: "number", value: entry.average_payment, format: "money" },
    { kind: "number", value: entry.hours_worked },
    { kind: "number", value: entry.shift_days, format: "integer" },
    { kind: "number", value: entry.earnings_per_hour, format: "money" },
    { kind: "number", value: entry.active_days, format: "integer" },
    { kind: "date", value: entry.last_payment_at },
  ]);
  const name = `leaderboard-${board.metric.toLowerCase().replace(/_/g, "-")}-${board.date_from}-to-${board.date_to}.csv`;
  downloadBlob(toCsv({ name: "Leaderboard", header, rows }), name);
}

// ---------------------------------------------------------------- page

export function LeaderboardPage() {
  const user = useCurrentUser();
  const url = useUrlState();
  const [search, setSearch] = useState("");

  const today = lagosToday();
  const thisWeek = mondayOf(today);
  const metricParam = url.get("metric");
  const metric: LeaderboardMetric = isMetric(metricParam) ? metricParam : "PAYMENTS";
  const weekParam = url.get("week");
  const week = isDate(weekParam) && mondayOf(weekParam) <= thisWeek ? mondayOf(weekParam) : thisWeek;
  const weekEnd = addDays(week, 6);
  const dateTo = weekEnd < today ? weekEnd : today;
  const isThisWeek = week === thisWeek;

  const canView = user.user_type !== "DRIVER";
  const filters = { metric, dateFrom: week, dateTo };
  const query = useQuery({
    queryKey: queryKeys.leaderboard.board(filters),
    queryFn: ({ signal }) => getLeaderboard(filters, signal),
    enabled: canView,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    refetchInterval: isThisWeek ? 60_000 : false,
    ...CACHE.live,
  });

  const board = query.data;
  const entries = useMemo(() => board?.entries ?? [], [board]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter((entry) =>
      [fullName(entry), entry.username, entry.vehicle_plate_number ?? ""].some((text) => text.toLowerCase().includes(term)),
    );
  }, [entries, search]);

  if (!canView) return <AccessDenied />;
  if (query.error instanceof ApiError && query.error.status === 403) return <AccessDenied />;

  const config = METRICS[metric];
  const max = Math.max(0, ...entries.map((entry) => config.value(entry) ?? 0));
  const podium = entries.filter((entry) => entry.rank !== null).slice(0, 3);
  const unranked = entries.filter((entry) => entry.rank === null).length;
  const totals = board?.totals;
  const loading = query.isPending;
  const stale = query.isPlaceholderData;

  const setMetric = (next: LeaderboardMetric) => url.set({ metric: next === "PAYMENTS" ? null : next });
  const goToWeek = (monday: string) => url.set({ week: monday === thisWeek ? null : monday });

  return (
    <div className="mx-auto w-full max-w-7xl">
      <ConfigPageHeader
        showBackLink={false}
        icon="trophy"
        title="Driver leaderboard"
        description="Who is bringing in the most each week: ranked by DVA payments, total earned, or earnings per hour on shift."
        actions={
          <Button variant="secondary" disabled={!board || entries.length === 0} onClick={() => board && exportBoard(board)}>
            <Icon name="download" className="size-4" />
            Export CSV
          </Button>
        }
      />

      {/* Controls: what to rank on, and which week */}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Rank drivers by" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-subtle/60 p-1 lg:inline-grid lg:w-auto">
          {METRIC_ORDER.map((key) => {
            const active = key === metric;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                title={METRICS[key].hint}
                onClick={() => setMetric(key)}
                className={`min-w-0 truncate rounded-lg px-3 py-2 text-sm font-medium transition pointer-coarse:py-2.5 focus-visible:outline-2 focus-visible:outline-brand lg:px-4 ${
                  active ? "bg-surface text-foreground shadow-card" : "text-muted hover:text-foreground"
                }`}
              >
                <span className="sm:hidden">{METRICS[key].short}</span>
                <span className="hidden sm:inline">{METRICS[key].label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => goToWeek(addDays(week, -7))}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted transition hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand pointer-coarse:size-11"
          >
            <Icon name="arrowLeft" className="size-4" />
          </button>
          <button
            type="button"
            disabled={isThisWeek}
            onClick={() => goToWeek(thisWeek)}
            title={isThisWeek ? undefined : "Back to this week"}
            className="flex h-10 min-w-0 flex-1 flex-col items-center justify-center rounded-lg border border-border bg-surface px-3 text-center transition enabled:hover:bg-subtle disabled:cursor-default pointer-coarse:h-11 focus-visible:outline-2 focus-visible:outline-brand lg:w-64 lg:flex-none"
          >
            <span className="max-w-full truncate text-sm font-medium tabular-nums">{weekLabel(week, weekEnd)}</span>
            <span className="max-w-full truncate text-[0.7rem] leading-none text-muted">
              {isThisWeek ? "This week · so far" : week === addDays(thisWeek, -7) ? "Last week" : "Tap to return to this week"}
            </span>
          </button>
          <button
            type="button"
            aria-label="Next week"
            disabled={isThisWeek}
            onClick={() => goToWeek(addDays(week, 7))}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted transition hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:size-11"
          >
            <Icon name="arrowRight" className="size-4" />
          </button>
          {!isThisWeek && (
            <span className="hidden sm:block">
              <Button variant="ghost" onClick={() => goToWeek(thisWeek)}>
                This week
              </Button>
            </span>
          )}
        </div>
      </div>

      {query.isError && !board ? (
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={query.error instanceof Error ? query.error.message : "Something went wrong."} onRetry={() => query.refetch()} />
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${stale ? "opacity-60" : ""}`} aria-busy={loading || stale}>
          {/* Fleet totals for the week */}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="DVA payments" value={count.format(totals?.payment_count ?? 0)} loading={loading}>
              {totals && <Trend current={totals.payment_count} previous={totals.previous_payment_count} />}
            </StatCard>
            <StatCard label="Total earned" value={naira(totals?.total_earned ?? 0)} loading={loading}>
              {totals && <Trend current={totals.total_earned} previous={totals.previous_total_earned} />}
            </StatCard>
            <StatCard
              label="Fleet per hour"
              value={totals?.earnings_per_hour != null ? `${naira(totals.earnings_per_hour)}/h` : "–"}
              loading={loading}
            >
              <p className="mt-1 text-xs text-muted">{hours(totals?.hours_worked ?? 0)} on shift</p>
            </StatCard>
            <StatCard label="No payments" value={count.format(totals?.drivers_without_payments ?? 0)} loading={loading}>
              <p className="mt-1 text-xs text-muted">Active drivers, nothing received</p>
            </StatCard>
          </div>

          {!loading && entries.length === 0 ? (
            <div className="rounded-2xl border border-border bg-surface shadow-card">
              <EmptyState
                icon="trophy"
                title={isThisWeek ? "No activity yet this week" : "No activity this week"}
                action={
                  <Button variant="secondary" onClick={() => goToWeek(addDays(week, -7))}>
                    <Icon name="arrowLeft" className="size-4" />
                    See the week before
                  </Button>
                }
              >
                Drivers appear here once a transfer lands in their DVA or they complete a pick-up and drop-off.
              </EmptyState>
            </div>
          ) : (
            <>
              {!loading && podium.length > 0 && <Podium entries={podium} metric={metric} />}

              <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
                <header className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between lg:px-5">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold">Rankings</h2>
                    <p className="text-xs text-muted">
                      {loading ? "Loading…" : `${totals?.ranked_drivers ?? 0} ranked by ${config.phrase}`}
                      {!loading && unranked > 0 && ` · ${unranked} not ranked yet`}
                      {board && <span title={formatDateTime(board.generated_at)}> · updated {formatRelative(board.generated_at).toLowerCase()}</span>}
                    </p>
                  </div>
                  <div className="w-full sm:w-64">
                    <SearchInput value={search} onChange={setSearch} placeholder="Find a driver or plate" label="Find a driver" />
                  </div>
                </header>

                {/* Desktop column headings */}
                <div className={`hidden border-b border-border bg-subtle/40 px-5 py-2.5 text-xs font-medium text-muted lg:grid lg:items-center lg:gap-4 ${GRID}`}>
                  <span className="uppercase tracking-wide">Rank</span>
                  <span className="uppercase tracking-wide">Driver</span>
                  <SortHeader metric="PAYMENTS" active={metric === "PAYMENTS"} onSelect={setMetric} />
                  <SortHeader metric="TOTAL_EARNED" active={metric === "TOTAL_EARNED"} onSelect={setMetric} />
                  <SortHeader metric="EARNINGS_PER_HOUR" active={metric === "EARNINGS_PER_HOUR"} onSelect={setMetric} />
                  <span className="text-right uppercase tracking-wide">Hours</span>
                  <span className="text-right uppercase tracking-wide" title="Days with at least one payment">Days</span>
                </div>

                {loading ? (
                  <RankingSkeleton />
                ) : visible.length === 0 ? (
                  <EmptyState icon="search" title="No matching drivers">
                    Nobody on this week&apos;s board matches &ldquo;{search.trim()}&rdquo;.
                  </EmptyState>
                ) : (
                  <ul className="divide-y divide-border">
                    {visible.map((entry) => (
                      <RankingRow key={entry.user_id} entry={entry} metric={metric} max={max} />
                    ))}
                  </ul>
                )}
              </section>

              <p className="flex items-start gap-2 px-1 text-xs text-muted">
                <Icon name="info" className="mt-px size-3.5 shrink-0" />
                <span>
                  Hours on shift run from the pick-up checklist to the submitted drop-off checklist on the same day, so today&apos;s shift counts once
                  the driver drops off. Earnings per hour only uses money received on those shift days, and needs at least an hour of shifts. Arrows
                  compare with the driver&apos;s rank the week before.
                </span>
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
