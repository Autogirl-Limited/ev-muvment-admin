"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { EmptyState, ErrorState, Icon, SearchInput } from "@/components/dashboard/screen-kit";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { getRides, type Ride, type RideSort, type RideSummary, type Settlement, type StatusGroup } from "@/lib/api/bolt-rides";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { naira } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";

import {
  clock,
  count,
  dayLabel,
  driverHref,
  errorMessage,
  Gap,
  methodLabel,
  minutes,
  SETTLEMENT,
  SETTLEMENT_ORDER,
  SettlementChip,
  StatusChip,
  statusText,
  VarianceChip,
  when,
} from "./ride-parts";

/** "cash_discount" → "Cash discount", "fees.commission" → "Fees · commission". */
function priceLabel(key: string) {
  const text = key.replaceAll(".", " · ").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Everything Bolt sent in this ride's price block, so a fare can be matched to Bolt's reports. */
function PriceBreakdown({ values }: { values?: Record<string, number | string> }) {
  const entries = Object.entries(values ?? {});
  if (entries.length === 0) return null;
  return (
    <details className="group rounded-xl border border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        Price breakdown from Bolt
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-muted transition group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-border px-4 py-3 text-sm sm:grid-cols-2">
        {entries.map(([key, value]) => (
          <div key={key} className="flex min-w-0 items-baseline justify-between gap-3">
            <dt className="min-w-0 text-muted [overflow-wrap:anywhere]">{priceLabel(key)}</dt>
            <dd className="shrink-0 font-medium tabular-nums">{typeof value === "number" ? naira(value) : value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

const PAGE_SIZE = 25;

const SORTS: Array<{ value: RideSort; label: string }> = [
  { value: "NEWEST", label: "Newest first" },
  { value: "OLDEST", label: "Oldest first" },
  { value: "FARE_HIGH", label: "Highest fare" },
  { value: "FARE_LOW", label: "Lowest fare" },
];

const GROUPS: Array<{ key: StatusGroup; label: string; total: (t: RideSummary["totals"]) => number }> = [
  { key: "FINISHED", label: "Finished", total: (t) => t.finished },
  { key: "CANCELLED", label: "Cancelled", total: (t) => t.cancelled },
  { key: "NO_SHOW", label: "No-show", total: (t) => t.no_show },
  { key: "MISSED", label: "Missed", total: (t) => t.missed },
];

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition pointer-coarse:py-2 ${active ? "border-brand bg-brand-soft text-brand" : "border-border text-muted hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}

/** Where a ride went from and to, as two short lines with route dots. */
function Route({ ride, compact = false }: { ride: Ride; compact?: boolean }) {
  if (!ride.pickup_address && !ride.dropoff_address) return <span className="text-sm text-muted">No route details</span>;
  return (
    <span className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-2 gap-y-0.5 text-sm">
      <span aria-hidden className="size-2 rounded-full border-2 border-brand" />
      <span className={`min-w-0 ${compact ? "truncate" : "[overflow-wrap:anywhere]"}`} title={ride.pickup_address ?? undefined}>
        {ride.pickup_address ?? "Pickup not recorded"}
      </span>
      <span aria-hidden className="size-2 rounded-sm bg-foreground/70" />
      <span className={`min-w-0 text-muted ${compact ? "truncate" : "[overflow-wrap:anywhere]"}`} title={ride.dropoff_address ?? undefined}>
        {ride.dropoff_address ?? "Drop-off not recorded"}
      </span>
    </span>
  );
}

/** The amount that matters for a ride: its fare, or the cancellation fee when it didn't finish. */
function amount(ride: Ride) {
  if (ride.status_group === "FINISHED") return ride.fare ?? 0;
  return ride.cancellation_fee ?? 0;
}

function Amount({ ride, className = "" }: { ride: Ride; className?: string }) {
  const value = amount(ride);
  if (ride.status_group !== "FINISHED" && value === 0) return <span className={`text-muted ${className}`}>–</span>;
  return (
    <span className={`font-semibold tabular-nums ${className}`}>
      {naira(value)}
      {ride.status_group !== "FINISHED" && <span className="block text-[11px] font-normal text-muted">cancellation fee</span>}
    </span>
  );
}

const rideTime = (ride: Ride) => ride.finished_at ?? ride.requested_at;

// ---------------------------------------------------------------- ride detail

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-subtle/70 px-3 py-2.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function mapsLink(ride: Ride) {
  const located = ride.stops.filter((stop) => stop.lat != null && stop.lng != null);
  if (located.length < 2) return null;
  const point = (stop: (typeof located)[number]) => `${stop.lat},${stop.lng}`;
  const params = new URLSearchParams({ api: "1", origin: point(located[0]), destination: point(located[located.length - 1]), travelmode: "driving" });
  const waypoints = located.slice(1, -1).map(point);
  if (waypoints.length) params.set("waypoints", waypoints.join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

const STOP_LABEL: Record<string, string> = { pickup: "Pickup", dropoff: "Drop-off", waypoint: "Stop" };

export function RideDialog({ ride, range, showDriver }: { ride: Ride; range: { dateFrom: string; dateTo: string }; showDriver: boolean }) {
  const settlement = SETTLEMENT[ride.settlement];
  const map = mapsLink(ride);
  const charges = [
    { label: "Ride price (from Bolt)", value: ride.fare },
    { label: "Tip", value: ride.tip },
    { label: "Booking fee", value: ride.booking_fee },
    { label: "Toll", value: ride.toll_fee },
    { label: "Cancellation fee", value: ride.cancellation_fee },
  ].filter((item) => item.value != null && item.value !== 0);
  const times = [
    { label: "Requested", at: ride.requested_at },
    { label: "Accepted", at: ride.accepted_at },
    { label: "Picked up", at: ride.picked_up_at },
    { label: ride.status_group === "FINISHED" ? "Finished" : "Closed", at: ride.finished_at },
  ].filter((item): item is { label: string; at: string } => !!item.at);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip ride={ride} />
        <SettlementChip settlement={ride.settlement} />
        {ride.category_name && <span className="rounded-full bg-subtle px-2 py-0.5 text-xs font-medium text-muted">{ride.category_name}</span>}
      </div>

      {/* Money */}
      <div className="rounded-2xl border border-border p-4">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div>
            <p className="text-xs text-muted">{ride.status_group === "FINISHED" ? "Ride price" : "Charged"}</p>
            <p className="text-3xl font-semibold tracking-tight tabular-nums">
              {naira(amount(ride))}
              {ride.status_group === "FINISHED" && (ride.tip ?? 0) > 0 && <span className="ml-2 text-sm font-medium text-muted">+ {naira(ride.tip ?? 0)} tip</span>}
            </p>
          </div>
          <p className="text-sm text-muted">{methodLabel(ride.payment_method)}</p>
        </div>
        <p className="mt-3 flex items-start gap-2 text-sm">
          <Icon name={settlement.icon} className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>{settlement.hint}</span>
        </p>
        {charges.length > 1 && (
          <dl className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
            {charges.map((item) => (
              <div key={item.label} className="flex justify-between gap-3">
                <dt className="text-muted">{item.label}</dt>
                <dd className="tabular-nums">{naira(item.value ?? 0, 2)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {/* DVA cover for a cash ride */}
      {ride.settlement === "DVA" &&
        (ride.dva_check ? (
          <div className="rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">DVA on {dayLabel(ride.dva_check.day)}</h3>
              <VarianceChip status={ride.dva_check.status} />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
              <div className="min-w-0">
                <dt className="text-xs text-muted">Bolt cash that day</dt>
                <dd className="font-semibold tabular-nums">{naira(ride.dva_check.bolt_cash)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted">Paid into DVA</dt>
                <dd className="font-semibold tabular-nums">{naira(ride.dva_check.dva_amount)}</dd>
              </div>
              <div className="min-w-0 text-right">
                <dt className="text-xs text-muted">Gap</dt>
                <dd><Gap value={ride.dva_check.variance} status={ride.dva_check.status} /></dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-muted">
              DVA transfers can&apos;t be matched to single rides, so this compares the driver&apos;s whole day: {count.format(ride.dva_check.dva_transfers)}{" "}
              {ride.dva_check.dva_transfers === 1 ? "transfer" : "transfers"} against all their cash rides.
            </p>
          </div>
        ) : (
          <p className="rounded-xl bg-amber-400/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            This Bolt driver isn&apos;t linked to one of our drivers yet, so their DVA can&apos;t be checked. Link them on the Bolt vs DVA page.
          </p>
        ))}

      {/* Route */}
      {ride.stops.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Route</h3>
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                Open in Google Maps
                <Icon name="external" className="size-3" />
              </a>
            )}
          </div>
          <ol className="relative space-y-3 pl-6">
            <span aria-hidden className="absolute bottom-2 left-[5px] top-2 w-px bg-border" />
            {ride.stops.map((stop, index) => (
              <li key={index} className="relative text-sm">
                <span
                  aria-hidden
                  className={`absolute -left-6 top-1 size-3 ${stop.type === "dropoff" ? "rounded-sm bg-foreground/70" : stop.type === "pickup" ? "rounded-full border-2 border-brand bg-surface" : "rounded-full border-2 border-muted bg-surface"}`}
                />
                <span className="block text-xs text-muted">
                  {STOP_LABEL[stop.type] ?? stop.type}
                  {stop.arrived_at ? ` · arrived ${clock(stop.arrived_at)}` : ""}
                  {stop.departed_at ? ` · left ${clock(stop.departed_at)}` : ""}
                </span>
                <span className="block [overflow-wrap:anywhere]">{stop.address ?? "Address not recorded"}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Trip facts */}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Fact label="Distance">{ride.distance_km != null ? `${ride.distance_km.toFixed(1)} km` : "–"}</Fact>
        <Fact label="Trip time">{minutes(ride.ride_duration_seconds) ?? "–"}</Fact>
        <Fact label="Time to pickup">{minutes(ride.pickup_duration_seconds) ?? "–"}</Fact>
        <Fact label="Rider rating">{ride.rating != null ? `${ride.rating.toFixed(0)} ★` : "Not rated"}</Fact>
        <Fact label="Vehicle">{[ride.vehicle_model, ride.vehicle_plate].filter(Boolean).join(" · ") || "–"}</Fact>
        <Fact label="Booked by">{ride.created_by ? ride.created_by.replaceAll("_", " ") : "–"}</Fact>
      </dl>

      {(ride.cancel_reason || ride.review_reason || ride.status_group !== "FINISHED") && (
        <div className="space-y-1 rounded-xl bg-subtle/70 px-4 py-3 text-sm">
          <p className="font-medium">{statusText(ride.status)}</p>
          {ride.cancel_reason && <p className="text-muted">Reason: {ride.cancel_reason}</p>}
          {ride.review_reason && <p className="text-muted">Price note: {ride.review_reason}</p>}
        </div>
      )}

      <PriceBreakdown values={ride.price_breakdown} />

      {times.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">Timeline</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            {times.map((item) => (
              <div key={item.label}>
                <dt className="text-xs text-muted">{item.label}</dt>
                <dd className="tabular-nums">{clock(item.at)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {showDriver && (
        <section className="flex flex-col gap-3 rounded-2xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
              {ride.driver.name.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium [overflow-wrap:anywhere]">{ride.driver.name}</p>
              <p className="text-xs text-muted [overflow-wrap:anywhere]">
                {[ride.driver.plate_number, ride.driver.username ? `@${ride.driver.username}` : null, ride.driver.phone].filter(Boolean).join(" · ") ||
                  (ride.driver.linked ? "" : "Bolt account, not linked")}
              </p>
            </div>
          </div>
          {ride.driver.key && (
            <Link
              href={driverHref(ride.driver.key, range)}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium transition hover:bg-subtle pointer-coarse:h-11"
            >
              All their rides
              <Icon name="chevronRight" className="size-4" />
            </Link>
          )}
        </section>
      )}

      <p className="text-xs text-muted [overflow-wrap:anywhere]">Bolt order {ride.order_reference}</p>
    </div>
  );
}

// ---------------------------------------------------------------- list with filters

export function RidesBrowser({
  range,
  driver,
  summary,
  title = "Rides",
}: {
  range: { dateFrom: string; dateTo: string; company?: number };
  /** Only this driver's rides (their key). */
  driver?: string;
  summary: RideSummary | undefined;
  title?: string;
}) {
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [group, setGroup] = useState<StatusGroup | null>(null);
  const [sort, setSort] = useState<RideSort>("NEWEST");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Ride | null>(null);
  const term = useDebounced(search).trim();

  // Back to page 1 whenever the period or driver changes.
  const scope = `${range.dateFrom}|${range.dateTo}|${range.company ?? ""}|${driver ?? ""}`;
  const [lastScope, setLastScope] = useState(scope);
  if (scope !== lastScope) {
    setLastScope(scope);
    setPage(1);
  }

  const params = {
    ...range,
    driver,
    settlement: settlement ?? undefined,
    statusGroup: group ?? undefined,
    search: term || undefined,
    sort,
    page,
    page_size: PAGE_SIZE,
  };
  const rides = useQuery({
    queryKey: queryKeys.boltRides.list(params),
    queryFn: ({ signal }) => getRides(params, signal),
    placeholderData: keepPreviousData,
    ...CACHE.live,
  });
  const items = rides.data?.items ?? [];
  const filtered = settlement !== null || group !== null || term !== "";
  const clear = () => {
    setSettlement(null);
    setGroup(null);
    setSearch("");
    setPage(1);
  };
  const shares = summary?.settlements ?? [];

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-sm font-semibold">
            {title}
            {rides.data && <span className="font-normal text-muted"> · {count.format(rides.data.pagination.total_items)}</span>}
          </h2>
          <div className="grid gap-2 sm:grid-cols-[1fr_12rem] lg:w-[30rem]">
            <SearchInput
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder={driver ? "Address, order or ride type" : "Driver, plate, address or order"}
              label="Search rides"
            />
            <Select label="Sort rides" hideLabel value={sort} onChange={(event) => { setSort(event.target.value as RideSort); setPage(1); }}>
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted">Paid</span>
          <FilterChip active={settlement === null} onClick={() => { setSettlement(null); setPage(1); }}>
            All
          </FilterChip>
          {SETTLEMENT_ORDER.map((key) => {
            const share = shares.find((s) => s.settlement === key);
            if (!share?.rides && settlement !== key) return null;
            return (
              <FilterChip key={key} active={settlement === key} onClick={() => { setSettlement(settlement === key ? null : key); setPage(1); }}>
                <span aria-hidden className={`size-2 rounded-full ${SETTLEMENT[key].swatch}`} />
                {SETTLEMENT[key].short}
                <span className="tabular-nums opacity-70">{count.format(share?.rides ?? 0)}</span>
              </FilterChip>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted">Status</span>
          <FilterChip active={group === null} onClick={() => { setGroup(null); setPage(1); }}>
            All
          </FilterChip>
          {GROUPS.map((item) => {
            const n = summary ? item.total(summary.totals) : 0;
            if (!n && group !== item.key) return null;
            return (
              <FilterChip key={item.key} active={group === item.key} onClick={() => { setGroup(group === item.key ? null : item.key); setPage(1); }}>
                {item.label}
                <span className="tabular-nums opacity-70">{count.format(n)}</span>
              </FilterChip>
            );
          })}
        </div>
      </div>

      {rides.isPending ? (
        <div role="status" aria-label="Loading rides" className="animate-pulse divide-y divide-border">
          {[0, 1, 2, 3, 4, 5].map((row) => <div key={row} className="h-20 bg-subtle/40" />)}
        </div>
      ) : rides.isError && !rides.data ? (
        <ErrorState message={errorMessage(rides.error, "Couldn't load rides.")} onRetry={() => rides.refetch()} />
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState icon="search" title="No rides match" action={<Button variant="secondary" onClick={clear}>Clear filters</Button>}>
            Try a different search or filter.
          </EmptyState>
        ) : (
          <EmptyState icon="car" title="No rides in this period">
            Rides appear here as they sync from Bolt.
          </EmptyState>
        )
      ) : (
        <div className={`transition-opacity ${rides.isPlaceholderData ? "opacity-60" : ""}`} aria-busy={rides.isFetching}>
          {/* Desktop table */}
          <table className="hidden w-full table-fixed text-sm xl:table">
            <thead className="whitespace-nowrap bg-subtle/70 text-xs uppercase text-muted">
              <tr>
                <th className="w-36 px-5 py-3 text-left font-semibold">When</th>
                {!driver && <th className="w-48 px-3 py-3 text-left font-semibold">Driver</th>}
                <th className="px-3 py-3 text-left font-semibold">Route</th>
                <th className="w-32 px-3 py-3 text-left font-semibold">Status</th>
                <th className="w-40 px-3 py-3 text-left font-semibold">Paid</th>
                <th className="w-32 px-5 py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((ride) => {
                const at = rideTime(ride);
                return (
                  <tr
                    key={ride.order_reference}
                    tabIndex={0}
                    onClick={() => setSelected(ride)}
                    onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), setSelected(ride))}
                    className="cursor-pointer align-top transition hover:bg-subtle/50 focus-visible:bg-subtle/60 focus-visible:outline-none"
                  >
                    <td className="px-5 py-3">
                      <p className="font-medium tabular-nums">{at ? clock(at) : "–"}</p>
                      <p className="text-xs text-muted">{dayLabel(ride.ride_date)}</p>
                    </td>
                    {!driver && (
                      <td className="px-3 py-3">
                        <p className="truncate font-medium" title={ride.driver.name}>{ride.driver.name}</p>
                        <p className="truncate text-xs text-muted">{ride.driver.plate_number ?? ride.vehicle_plate ?? (ride.driver.linked ? "" : "Not linked")}</p>
                      </td>
                    )}
                    <td className="px-3 py-3">
                      <Route ride={ride} compact />
                    </td>
                    <td className="px-3 py-3">
                      <StatusChip ride={ride} />
                    </td>
                    <td className="px-3 py-3">
                      <SettlementChip settlement={ride.settlement} compact />
                      <p className="mt-1 truncate text-xs text-muted">{methodLabel(ride.payment_method)}</p>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Amount ride={ride} />
                      {ride.dva_check && ride.dva_check.status === "SHORT" && (
                        <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-danger" title="That day's DVA payments were short of that day's Bolt cash">
                          <Icon name="arrowDown" className="size-3" />
                          DVA short that day
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Phone and tablet cards */}
          <ul className="divide-y divide-border xl:hidden">
            {items.map((ride) => {
              const at = rideTime(ride);
              return (
                <li key={ride.order_reference}>
                  <button type="button" onClick={() => setSelected(ride)} className="w-full space-y-2.5 px-4 py-3.5 text-left transition active:bg-subtle/60 sm:px-5">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium [overflow-wrap:anywhere]">{driver ? (at ? when(at) : dayLabel(ride.ride_date)) : ride.driver.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {driver
                            ? [ride.category_name, ride.distance_km != null ? `${ride.distance_km.toFixed(1)} km` : null].filter(Boolean).join(" · ")
                            : [at ? when(at) : dayLabel(ride.ride_date), ride.driver.plate_number].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <Amount ride={ride} className="shrink-0 text-right text-base" />
                    </span>
                    <Route ride={ride} compact />
                    <span className="flex flex-wrap items-center gap-1.5">
                      <SettlementChip settlement={ride.settlement} compact />
                      {ride.status_group !== "FINISHED" && <StatusChip ride={ride} />}
                      {ride.dva_check && <VarianceChip status={ride.dva_check.status} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <Pagination pagination={rides.data?.pagination} onPage={setPage} noun="rides" />
        </div>
      )}

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={selected ? `${selected.ride_date === range.dateTo && selected.ride_date === range.dateFrom ? "" : `${dayLabel(selected.ride_date)} · `}${rideTime(selected) ? clock(rideTime(selected) as string) : "Ride"}` : "Ride"} size="lg">
        {selected && <RideDialog ride={selected} range={range} showDriver={!driver} />}
      </Modal>
    </section>
  );
}
