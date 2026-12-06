"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";

import { Icon, type IconName } from "@/components/dashboard/screen-kit";
import { addDays, DateRangePicker, lagosToday, type DatePreset } from "@/components/ui/date-range-picker";
import { ApiError } from "@/lib/api/browser";
import type { VarianceStatus } from "@/lib/api/bolt-variance";
import type { DriverRideStats, Ride, RideDay, RideSummary, Settlement, SettlementShare, StatusGroup } from "@/lib/api/bolt-rides";
import { companyFromParam } from "@/components/bolt-variance/companies";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { LAGOS, naira } from "@/lib/format";

export const MAX_RANGE_DAYS = 92;
const PRESETS: DatePreset[] = ["today", "yesterday", "7", "week", "lastWeek", "month", "lastMonth"];

// ---------------------------------------------------------------- formatting

export const count = new Intl.NumberFormat("en-NG");
const dayFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDayFormat = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: LAGOS });
const whenFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: LAGOS });

export const dayLabel = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));
export const shortDay = (day: string) => shortDayFormat.format(new Date(`${day}T00:00:00Z`));
export const clock = (iso: string) => timeFormat.format(new Date(iso));
export const when = (iso: string) => `${whenFormat.format(new Date(iso))}, ${clock(iso)}`;
export const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export function minutes(seconds: number | null | undefined) {
  if (seconds == null) return null;
  const total = Math.round(seconds / 60);
  if (total < 60) return `${total} min`;
  return `${Math.floor(total / 60)} h ${total % 60} min`;
}

export function percent(value: number | null | undefined) {
  return value == null ? "–" : `${Math.round(value * 100)}%`;
}

/** "−₦3,000", "+₦500", "₦0" */
export function signed(value: number) {
  const rounded = Math.round(value);
  if (rounded === 0) return naira(0);
  return `${rounded < 0 ? "−" : "+"}${naira(Math.abs(rounded))}`;
}

/** ₦1.2M, ₦45k: for chart axes only. */
export function compactNaira(value: number) {
  return `₦${new Intl.NumberFormat("en-NG", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

// ---------------------------------------------------------------- how it was paid

/**
 * Settlement colours are a validated categorical set (amber / blue / pink):
 * distinct for colour-blind readers in light and dark mode. Never reuse them for status.
 */
export const SETTLEMENT: Record<Settlement, { label: string; short: string; hint: string; chip: string; swatch: string; icon: IconName }> = {
  DVA: {
    label: "Cash · due in DVA",
    short: "Cash → DVA",
    hint: "The rider paid the driver cash. It should reach us through the driver's DVA.",
    chip: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
    swatch: "bg-amber-600",
    icon: "wallet",
  },
  BOLT: {
    label: "Paid on Bolt",
    short: "Bolt app",
    hint: "Paid in the Bolt app (card, wallet or business account). Bolt collects it, not the driver.",
    chip: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
    swatch: "bg-blue-600 dark:bg-blue-500",
    icon: "bolt",
  },
  TERMINAL: {
    label: "Card terminal",
    short: "Terminal",
    hint: "Paid by card on the driver's card terminal.",
    chip: "bg-pink-500/15 text-pink-700 dark:text-pink-300",
    swatch: "bg-pink-600 dark:bg-pink-500",
    icon: "bank",
  },
  NONE: {
    label: "Not charged",
    short: "Not charged",
    hint: "Nothing was charged for this request.",
    chip: "bg-subtle text-muted",
    swatch: "bg-muted/40",
    icon: "x",
  },
};

export const SETTLEMENT_ORDER: Settlement[] = ["DVA", "BOLT", "TERMINAL", "NONE"];

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  in_app: "In-app (card or wallet)",
  card_terminal: "Card terminal",
  business: "Business account",
};

export const methodLabel = (method: string | null) => (method ? (METHOD_LABEL[method] ?? method.replaceAll("_", " ")) : "Unknown");

export function SettlementChip({ settlement, compact = false }: { settlement: Settlement; compact?: boolean }) {
  const config = SETTLEMENT[settlement];
  return (
    <span title={config.hint} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${config.chip}`}>
      <Icon name={config.icon} className="size-3" />
      {compact ? config.short : config.label}
    </span>
  );
}

// ---------------------------------------------------------------- ride status

export const STATUS_GROUP: Record<StatusGroup, { label: string; chip: string; icon: IconName }> = {
  FINISHED: { label: "Finished", chip: "bg-success-soft text-success", icon: "check" },
  CANCELLED: { label: "Cancelled", chip: "bg-danger-soft text-danger", icon: "x" },
  NO_SHOW: { label: "No-show", chip: "bg-amber-400/15 text-amber-700 dark:text-amber-300", icon: "userMinus" },
  MISSED: { label: "Missed", chip: "bg-subtle text-muted", icon: "clock" },
  OTHER: { label: "Other", chip: "bg-subtle text-muted", icon: "info" },
};

const STATUS_TEXT: Record<string, string> = {
  finished: "Finished",
  rider_cancelled: "Cancelled by the rider",
  driver_cancelled_after_accept: "Cancelled by the driver",
  rider_did_not_show: "Rider didn't show up",
  driver_did_not_respond: "Driver didn't respond",
  driver_rejected: "Driver declined",
};

export const statusText = (status: string) => STATUS_TEXT[status] ?? status.replaceAll("_", " ");

export function StatusChip({ ride }: { ride: Pick<Ride, "status" | "status_group"> }) {
  const config = STATUS_GROUP[ride.status_group];
  return (
    <span title={statusText(ride.status)} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${config.chip}`}>
      <Icon name={config.icon} className="size-3" />
      {config.label}
    </span>
  );
}

export const VARIANCE: Record<VarianceStatus, { label: string; chip: string; icon: IconName }> = {
  SHORT: { label: "DVA short", chip: "bg-danger-soft text-danger", icon: "arrowDown" },
  OVER: { label: "DVA over", chip: "bg-success-soft text-success", icon: "arrowUp" },
  BALANCED: { label: "DVA covered", chip: "bg-brand-soft text-brand", icon: "check" },
  UNLINKED: { label: "Not linked", chip: "bg-amber-400/15 text-amber-700 dark:text-amber-300", icon: "unlink" },
  NOT_ON_BOLT: { label: "No Bolt account", chip: "bg-subtle text-muted", icon: "info" },
};

export function VarianceChip({ status }: { status: VarianceStatus }) {
  const config = VARIANCE[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${config.chip}`}>
      <Icon name={config.icon} className="size-3" />
      {config.label}
    </span>
  );
}

export function Gap({ value, status, className = "" }: { value: number | null; status?: VarianceStatus; className?: string }) {
  if (value === null) return <span className={`text-muted ${className}`}>–</span>;
  const rounded = Math.round(value);
  const tone = status === "BALANCED" || rounded === 0 ? "text-muted" : rounded < 0 ? "text-danger" : "text-success";
  return <span className={`font-semibold tabular-nums ${tone} ${className}`}>{signed(value)}</span>;
}

// ---------------------------------------------------------------- date range in the URL

/** The period, from `?from=&to=`. Default: the last 7 days including today. */
export function useRideRange() {
  const url = useUrlState();
  const today = lagosToday();
  const defaultFrom = addDays(today, -6);
  const fromParam = url.get("from");
  const toParam = url.get("to");
  const valid = isDate(fromParam) && isDate(toParam) && fromParam <= toParam && toParam <= today && spanDays(fromParam, toParam) <= MAX_RANGE_DAYS;
  const dateFrom = valid ? fromParam : defaultFrom;
  const dateTo = valid ? toParam : today;
  const company = companyFromParam(url.get("company"));
  const goTo = (next: { from: string; to: string }) => {
    const isDefault = next.from === defaultFrom && next.to === today;
    url.set({ from: isDefault ? null : next.from, to: isDefault ? null : next.to });
  };
  const setCompany = (next: number | undefined) => url.set({ company: next === undefined ? null : String(next) });
  return {
    url,
    today,
    dateFrom,
    dateTo,
    company,
    setCompany,
    range: { dateFrom, dateTo, company },
    span: spanDays(dateFrom, dateTo),
    goTo,
    isDefault: !valid,
  };
}

export function RangeNav({ range }: { range: ReturnType<typeof useRideRange> }) {
  const { dateFrom, dateTo, span, today, goTo } = range;
  const previous = { from: addDays(dateFrom, -span), to: addDays(dateTo, -span) };
  const next = { from: addDays(dateFrom, span), to: addDays(dateTo, span) };
  const canGoNext = next.to <= today;
  const button =
    "inline-flex size-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted shadow-card transition hover:bg-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label="Previous period" onClick={() => goTo(previous)} className={button}>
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
        title={range.isDefault ? "Last 7 days" : dateFrom === dateTo && dateFrom === today ? "Today so far" : undefined}
        className="min-w-0 flex-1 sm:w-80 sm:flex-none"
      />
      <button type="button" aria-label="Next period" disabled={!canGoNext} onClick={() => goTo(next)} className={button}>
        <Icon name="arrowRight" className="size-4" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- cards

export function Card({ title, subtitle, action, children, className = "" }: { title: string; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Tile({
  label,
  value,
  tone = "default",
  loading,
  icon,
  children,
}: {
  label: string;
  value: string;
  tone?: "default" | "danger" | "success" | "brand";
  loading: boolean;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  const colour = tone === "danger" ? "text-danger" : tone === "success" ? "text-success" : tone === "brand" ? "text-brand" : "";
  return (
    <div className="@container min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-card">
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase leading-snug tracking-wide text-muted">
        {icon}
        <span className="min-w-0">{label}</span>
      </p>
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

export function Swatch({ className }: { className: string }) {
  return <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-sm ${className}`} />;
}

// ---------------------------------------------------------------- where the money went

export function SettlementSplit({ settlements, loading }: { settlements: SettlementShare[] | undefined; loading: boolean }) {
  const charged = (settlements ?? []).filter((s) => s.settlement !== "NONE" && s.fares > 0);
  const total = charged.reduce((sum, s) => sum + s.fares, 0);
  const notCharged = (settlements ?? []).find((s) => s.settlement === "NONE");
  return (
    <Card title="How riders paid" subtitle="Share of fares by where the money went">
      {loading ? (
        <div className="space-y-3">
          <div className="h-3 animate-pulse rounded-full bg-subtle" />
          <div className="h-24 animate-pulse rounded-xl bg-subtle" />
        </div>
      ) : total === 0 ? (
        <p className="rounded-xl bg-subtle/60 px-4 py-6 text-center text-sm text-muted">No paid rides in this period.</p>
      ) : (
        <>
          <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" role="img" aria-label="Share of fares by payment">
            {charged.map((s) => (
              <span
                key={s.settlement}
                title={`${SETTLEMENT[s.settlement].label}: ${naira(s.fares)} (${percent(s.fares / total)})`}
                className={`h-full ${SETTLEMENT[s.settlement].swatch}`}
                style={{ width: `${(s.fares / total) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-4 divide-y divide-border">
            {SETTLEMENT_ORDER.map((key) => {
              const s = (settlements ?? []).find((item) => item.settlement === key);
              if (!s || s.rides === 0) return null;
              return (
                <li key={key} className="flex items-center gap-3 py-2.5 text-sm">
                  <Swatch className={SETTLEMENT[key].swatch} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{SETTLEMENT[key].label}</span>
                    <span className="block text-xs text-muted">
                      {count.format(s.rides)} {s.rides === 1 ? "ride" : "rides"}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-semibold tabular-nums">{key === "NONE" ? "–" : naira(s.fares)}</span>
                    {key !== "NONE" && <span className="block text-xs text-muted tabular-nums">{percent(s.fares / total)}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {notCharged && notCharged.rides > 0 && <p className="mt-1 text-xs text-muted">“Not charged” counts cancelled or missed requests with no fee.</p>}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- column chart

interface Column {
  key: string;
  /** Shown on the axis for a few columns only. */
  axisLabel: string;
  segments: Array<{ value: number; className: string }>;
  tooltip: ReactNode;
}

/** Vertical bars on one shared scale. Hover (or focus) a column for its figures. */
function ColumnChart({ columns, formatMax, ariaLabel, labelEvery }: { columns: Column[]; formatMax: (value: number) => string; ariaLabel: string; labelEvery: number }) {
  const [active, setActive] = useState<number | null>(null);
  const totals = columns.map((c) => c.segments.reduce((sum, s) => sum + s.value, 0));
  const max = Math.max(...totals, 0);
  const n = columns.length;
  return (
    <div className="relative" onMouseLeave={() => setActive(null)}>
      <div className="mb-1 flex justify-between text-[11px] tabular-nums text-muted">
        <span>{max > 0 ? formatMax(max) : ""}</span>
      </div>
      <div role="img" aria-label={ariaLabel} className={`relative flex h-40 items-end border-b border-border ${n > 40 ? "gap-px" : "gap-[2px] sm:gap-1"}`}>
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" />
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-border/70" />
        {columns.map((column, index) => {
          const height = max > 0 ? (totals[index] / max) * 100 : 0;
          return (
            <div
              key={column.key}
              tabIndex={0}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              className="relative flex h-full min-w-0 flex-1 items-end outline-none"
            >
              <div
                className={`flex w-full flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px] transition-opacity ${active !== null && active !== index ? "opacity-50" : ""}`}
                style={{ height: `${height}%`, minHeight: totals[index] > 0 ? 2 : 0 }}
              >
                {column.segments.map((segment, s) =>
                  segment.value > 0 ? <span key={s} className={`w-full shrink-0 ${segment.className}`} style={{ height: `${(segment.value / totals[index]) * 100}%` }} /> : null,
                )}
              </div>
            </div>
          );
        })}
        {active !== null && (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-full z-10 mb-2 w-max max-w-[14rem] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"
            style={
              active / n < 0.33
                ? { left: `${(active / n) * 100}%` }
                : active / n > 0.66
                  ? { right: `${((n - active - 1) / n) * 100}%` }
                  : { left: `${((active + 0.5) / n) * 100}%`, transform: "translateX(-50%)" }
            }
          >
            {columns[active].tooltip}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex text-[11px] text-muted">
        {columns.map((column, index) => (
          <span key={column.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">
            {index % labelEvery === 0 ? column.axisLabel : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function TooltipRow({ swatch, label, value }: { swatch?: string; label: string; value: string }) {
  return (
    <span className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-1.5 text-muted">
        {swatch && <Swatch className={swatch} />}
        {label}
      </span>
      <span className="font-medium tabular-nums text-foreground">{value}</span>
    </span>
  );
}

export function DailyChart({ daily, loading }: { daily: RideDay[] | undefined; loading: boolean }) {
  const days = daily ?? [];
  const fares = days.reduce((sum, d) => sum + d.fares, 0);
  const labelEvery = Math.max(1, Math.ceil(days.length / 7));
  return (
    <Card
      title="Fares by day"
      subtitle={loading ? " " : `${naira(fares)} across ${days.length} ${days.length === 1 ? "day" : "days"}`}
      action={
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {(["DVA", "BOLT", "TERMINAL"] as const).map((key) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <Swatch className={SETTLEMENT[key].swatch} />
              {SETTLEMENT[key].short}
            </span>
          ))}
        </div>
      }
    >
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl bg-subtle" />
      ) : fares === 0 ? (
        <p className="rounded-xl bg-subtle/60 px-4 py-14 text-center text-sm text-muted">No fares in this period.</p>
      ) : (
        <ColumnChart
          ariaLabel="Fares by day, split by payment"
          formatMax={compactNaira}
          labelEvery={labelEvery}
          columns={days.map((d) => ({
            key: d.day,
            axisLabel: shortDay(d.day),
            segments: [
              { value: d.cash, className: SETTLEMENT.DVA.swatch },
              { value: d.bolt, className: SETTLEMENT.BOLT.swatch },
              { value: d.terminal, className: SETTLEMENT.TERMINAL.swatch },
            ],
            tooltip: (
              <span className="grid gap-1">
                <span className="font-semibold text-foreground">{dayLabel(d.day)}</span>
                <TooltipRow label="Finished rides" value={count.format(d.rides)} />
                <TooltipRow swatch={SETTLEMENT.DVA.swatch} label="Cash" value={naira(d.cash)} />
                <TooltipRow swatch={SETTLEMENT.BOLT.swatch} label="Bolt app" value={naira(d.bolt)} />
                {d.terminal > 0 && <TooltipRow swatch={SETTLEMENT.TERMINAL.swatch} label="Terminal" value={naira(d.terminal)} />}
                <TooltipRow label="Total" value={naira(d.fares)} />
              </span>
            ),
          }))}
        />
      )}
    </Card>
  );
}

const hourLabel = (hour: number) => (hour === 0 ? "12am" : hour < 12 ? `${hour}am` : hour === 12 ? "12pm" : `${hour - 12}pm`);

export function HourlyChart({ hourly, loading, className }: { hourly: number[] | undefined; loading: boolean; className?: string }) {
  const hours = hourly ?? [];
  const total = hours.reduce((sum, n) => sum + n, 0);
  const peak = total > 0 ? hours.indexOf(Math.max(...hours)) : -1;
  return (
    <Card className={className} title="Busiest hours" subtitle={peak >= 0 ? `Most rides finish around ${hourLabel(peak)} (Lagos time)` : "Finished rides by hour of day"}>
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl bg-subtle" />
      ) : total === 0 ? (
        <p className="rounded-xl bg-subtle/60 px-4 py-14 text-center text-sm text-muted">No finished rides in this period.</p>
      ) : (
        <ColumnChart
          ariaLabel="Finished rides by hour of day"
          formatMax={(value) => `${count.format(value)} rides`}
          labelEvery={6}
          columns={hours.map((n, hour) => ({
            key: String(hour),
            axisLabel: hourLabel(hour),
            segments: [{ value: n, className: "bg-brand" }],
            tooltip: (
              <span className="grid gap-1">
                <span className="font-semibold text-foreground">
                  {hourLabel(hour)} – {hourLabel((hour + 1) % 24)}
                </span>
                <TooltipRow label="Finished rides" value={count.format(n)} />
              </span>
            ),
          }))}
        />
      )}
    </Card>
  );
}

export function Categories({ categories, loading }: { categories: RideSummary["categories"] | undefined; loading: boolean }) {
  const list = categories ?? [];
  const max = Math.max(...list.map((c) => c.rides), 0);
  return (
    <Card title="Ride types" subtitle="Finished rides by Bolt category">
      {loading ? (
        <div className="h-40 animate-pulse rounded-xl bg-subtle" />
      ) : list.length === 0 ? (
        <p className="rounded-xl bg-subtle/60 px-4 py-12 text-center text-sm text-muted">No finished rides in this period.</p>
      ) : (
        <ul className="space-y-3">
          {list.map((c) => (
            <li key={c.name} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{c.name}</span>
                <span className="shrink-0 text-xs text-muted tabular-nums">
                  {count.format(c.rides)} · {naira(c.fares)}
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-subtle">
                <div className="h-full rounded-full bg-brand" style={{ width: `${max > 0 ? (c.rides / max) * 100 : 0}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function TopDrivers({ drivers, loading, range }: { drivers: DriverRideStats[] | undefined; loading: boolean; range: { dateFrom: string; dateTo: string } }) {
  const list = drivers ?? [];
  return (
    <Card title="Top drivers" subtitle="By fares in this period">
      {loading ? (
        <div className="h-40 animate-pulse rounded-xl bg-subtle" />
      ) : list.length === 0 ? (
        <p className="rounded-xl bg-subtle/60 px-4 py-12 text-center text-sm text-muted">No rides in this period.</p>
      ) : (
        <ol className="-mx-2 space-y-0.5">
          {list.map((d, index) => (
            <li key={d.key}>
              <Link
                href={driverHref(d.key, range)}
                className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-subtle/60"
              >
                <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-subtle text-xs font-semibold tabular-nums text-muted">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{d.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {count.format(d.rides)} {d.rides === 1 ? "ride" : "rides"}
                    {d.plate_number ? ` · ${d.plate_number}` : d.linked ? "" : " · not linked"}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">{naira(d.fares)}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function driverHref(key: string, range?: { dateFrom: string; dateTo: string; company?: number }) {
  const query = range ? `?from=${range.dateFrom}&to=${range.dateTo}${range.company !== undefined ? `&company=${range.company}` : ""}` : "";
  return `/rides/drivers/${encodeURIComponent(key)}${query}`;
}
