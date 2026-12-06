"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { EmptyState, ErrorState, Icon, SearchInput } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TrackingMap, type TrackingMapPoint } from "@/components/vehicle-tracking/tracking-map";
import { getOnlineDrivers, type OnlineDriver, type OnlineDrivers, type OnlineState } from "@/lib/api/bolt-rides";
import { formatRelative, naira } from "@/lib/format";
import { queryKeys } from "@/lib/query/keys";

import { count, driverHref, errorMessage } from "./ride-parts";

/** Map car colour, list dot and plain-language label for each live state. */
export const ONLINE_STATE: Record<OnlineState, { label: string; short: string; dot: string; tone: TrackingMapPoint["tone"] }> = {
  on_ride: { label: "On a ride", short: "On a ride", dot: "bg-blue-600", tone: "route" },
  waiting: { label: "Waiting for a ride", short: "Waiting", dot: "bg-green-600", tone: "online" },
  on_break: { label: "On a break", short: "On a break", dot: "bg-amber-600", tone: "ack" },
  unknown: { label: "Online", short: "Online", dot: "bg-slate-500", tone: "offline" },
};

const FILTERS: Array<{ key: "ALL" | OnlineState; label: string }> = [
  { key: "ALL", label: "All online" },
  { key: "on_ride", label: "On a ride" },
  { key: "waiting", label: "Waiting" },
  { key: "on_break", label: "On a break" },
];

const ORDER_STATE: Record<string, string> = {
  driver_booking: "Getting a request",
  waiting_driver_confirmation: "Deciding on a request",
  driver_accepted: "Heading to pickup",
  driver_arrived_to_client: "At pickup",
  driving_with_client: "Rider on board",
  arrived_to_destination: "At drop-off",
};

/** "for 12 min", "for 1 h 5 min" */
function sinceLabel(iso: string | null, now: number) {
  if (!iso) return null;
  const minutesAgo = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `for ${minutesAgo} min`;
  const hours = Math.floor(minutesAgo / 60);
  const rest = minutesAgo % 60;
  return `for ${hours} h${rest ? ` ${rest} min` : ""}`;
}

export function useOnlineDrivers(company: number | undefined, { enabled = true, live = true, everyMs }: { enabled?: boolean; live?: boolean; everyMs?: number } = {}) {
  return useQuery({
    queryKey: queryKeys.boltRides.online(company),
    queryFn: ({ signal }) => getOnlineDrivers({ company }, signal),
    enabled,
    // Live view: follow the server's cache window. Paused tabs don't poll (React Query's default).
    refetchInterval: (q) => (live ? (everyMs ?? (q.state.data?.refresh_seconds ?? 15) * 1000) : false),
    refetchOnWindowFocus: true,
    staleTime: 10_000,
    gcTime: 5 * 60_000,
  });
}

function LiveDot({ paused = false }: { paused?: boolean }) {
  return (
    <span aria-hidden className="relative inline-flex size-2.5 shrink-0">
      {!paused && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />}
      <span className={`relative inline-flex size-2.5 rounded-full ${paused ? "bg-muted" : "bg-success"}`} />
    </span>
  );
}

/** A slim live summary for the top of the Rides page. */
export function OnlineStrip({ company, onOpen }: { company: number | undefined; onOpen: () => void }) {
  const online = useOnlineDrivers(company, { everyMs: 30_000 });
  const data = online.data;
  if (online.isError && !data) return null;
  if (data && !data.configured) return null;
  const c = data?.counts;

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <LiveDot />
        <div className="min-w-0">
          {online.isPending ? (
            <div className="h-5 w-48 animate-pulse rounded bg-subtle" />
          ) : (
            <p className="text-sm">
              <span className="font-semibold tabular-nums">{count.format(c?.total ?? 0)}</span>{" "}
              {c?.total === 1 ? "driver" : "drivers"} online on Bolt now
            </p>
          )}
          <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
            {(["on_ride", "waiting", "on_break"] as const).map((state) => (
              <span key={state} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`size-2 rounded-full ${ONLINE_STATE[state].dot}`} />
                {count.format(c?.[state] ?? 0)} {ONLINE_STATE[state].short.toLowerCase()}
              </span>
            ))}
          </p>
        </div>
      </div>
      <Button variant="secondary" onClick={onOpen} className="shrink-0">
        <Icon name="mapPin" className="size-4" />
        See them on the map
      </Button>
    </section>
  );
}

function DriverItem({ driver, selected, showCompany, now, onSelect }: { driver: OnlineDriver; selected: boolean; showCompany: boolean; now: number; onSelect: () => void }) {
  const state = ONLINE_STATE[driver.state];
  const order = driver.current_order;
  const vehicle = [driver.vehicle.colour, driver.vehicle.make, driver.vehicle.model].filter(Boolean).join(" ");
  const hasLocation = driver.lat != null && driver.lng != null;
  return (
    <li data-driver={driver.bolt_uuid} className={`transition ${selected ? "bg-brand-soft/60" : ""}`}>
      <div className="flex items-start gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onSelect}
          disabled={!hasLocation}
          title={hasLocation ? "Show on the map" : "Bolt didn't share a location"}
          className="flex min-w-0 flex-1 items-start gap-3 text-left disabled:cursor-default"
        >
          <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-full ${state.dot}`} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-medium [overflow-wrap:anywhere]">{driver.name}</span>
              {!driver.linked && <span className="rounded-full bg-amber-400/15 px-1.5 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300">Not linked</span>}
            </span>
            <span className="block truncate text-xs text-muted">
              {[driver.plate_number, vehicle || null, showCompany ? driver.company_name : null].filter(Boolean).join(" · ") || "No vehicle details"}
            </span>
            <span className="mt-1 block text-xs">
              <span className="font-medium">{state.label}</span>
              {sinceLabel(driver.state_since, now) && <span className="text-muted"> {sinceLabel(driver.state_since, now)}</span>}
              {!hasLocation && <span className="text-muted"> · no location shared</span>}
            </span>
            {order && (
              <span className="mt-1.5 block rounded-lg bg-subtle/70 px-2.5 py-1.5 text-xs">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{(order.state && ORDER_STATE[order.state]) || "Current ride"}</span>
                  {order.price != null && <span className="font-semibold tabular-nums">{naira(order.price)}</span>}
                </span>
                {(order.pickup_address || order.dropoff_address) && (
                  <span className="mt-0.5 block text-muted [overflow-wrap:anywhere]">
                    {order.pickup_address ?? "Pickup"} → {order.dropoff_address ?? "Drop-off"}
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
        <Link
          href={driverHref(driver.key)}
          className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand transition hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
        >
          Rides
        </Link>
      </div>
    </li>
  );
}

/** The live map and list of drivers online on Bolt right now. */
export function OnlinePanel({ company }: { company: number | undefined }) {
  const [live, setLive] = useState(true);
  const online = useOnlineDrivers(company, { live });
  const data: OnlineDrivers | undefined = online.data;
  const [filter, setFilter] = useState<"ALL" | OnlineState>("ALL");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; at: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const list = useRef<HTMLUListElement>(null);
  const focusCount = useRef(0);

  // Keep "for 12 min" labels ticking between refreshes.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const drivers = useMemo(() => data?.drivers ?? [], [data]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return drivers
      .filter((d) => filter === "ALL" || d.state === filter)
      .filter((d) => !term || [d.name, d.bolt_name ?? "", d.plate_number ?? "", d.phone ?? "", d.username ?? ""].some((text) => text.toLowerCase().includes(term)));
  }, [drivers, filter, search]);
  const points = useMemo<TrackingMapPoint[]>(
    () =>
      visible.flatMap((d) =>
        d.lat == null || d.lng == null
          ? []
          : [{ id: d.bolt_uuid, latitude: d.lat, longitude: d.lng, label: `${d.name} · ${ONLINE_STATE[d.state].label}${d.plate_number ? ` · ${d.plate_number}` : ""}`, tone: ONLINE_STATE[d.state].tone }],
      ),
    [visible],
  );
  const showCompany = new Set(drivers.map((d) => d.company_id)).size > 1;
  const withoutLocation = visible.length - points.length;

  const selectById = useCallback((id: string) => {
    setSelected(id);
    list.current?.querySelector(`[data-driver="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  const choose = (driver: OnlineDriver) => {
    setSelected(driver.bolt_uuid);
    focusCount.current += 1;
    if (driver.lat != null && driver.lng != null) setFocus({ lat: driver.lat, lng: driver.lng, at: focusCount.current });
  };

  if (data && !data.configured) {
    return (
      <Alert tone="info">
        <strong className="font-semibold">Bolt isn&apos;t connected yet.</strong> Live drivers show here once the Bolt Fleet API keys are set on the server.
      </Alert>
    );
  }
  if (online.isError && !data) {
    return (
      <div className="rounded-2xl border border-border bg-surface shadow-card">
        <ErrorState message={errorMessage(online.error, "We couldn't get live drivers from Bolt just now.")} onRetry={() => online.refetch()} />
      </div>
    );
  }

  // The clock for "for 12 min": the 30-second tick, or the latest answer from Bolt if that's newer.
  const clock = Math.max(now, data ? Date.parse(data.fetched_at) : 0);
  const c = data?.counts;
  const counts: Record<string, number> = { ALL: c?.total ?? 0, on_ride: c?.on_ride ?? 0, waiting: c?.waiting ?? 0, on_break: c?.on_break ?? 0 };

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <header className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-1.5"><LiveDot paused={!live} /></span>
          <div className="min-w-0">
            <h2 className="font-semibold">Drivers online now</h2>
            <p className="text-xs text-muted">
              Live from Bolt
              {data && <> · updated {formatRelative(data.fetched_at)}</>}
              {live ? ` · refreshes every ${data?.refresh_seconds ?? 15} seconds` : " · live updates paused"}
            </p>
          </div>
        </div>
        <Button variant="secondary" onClick={() => setLive((value) => !value)} className="shrink-0">
          <Icon name={live ? "clock" : "refresh"} className="size-4" />
          {live ? "Pause live updates" : "Resume live updates"}
        </Button>
      </header>

      {data && data.errors.length > 0 && (
        <div className="flex items-start gap-2 border-b border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <Icon name="alertTriangle" className="mt-0.5 size-4 shrink-0" />
          <span>Some drivers may be missing. {data.errors.join(" ")} We&apos;ll try again on the next refresh.</span>
        </div>
      )}

      <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((option) => {
            const active = filter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(option.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition pointer-coarse:py-2 ${active ? "border-brand bg-brand-soft text-brand" : "border-border text-muted hover:text-foreground"}`}
              >
                {option.key !== "ALL" && <span aria-hidden className={`size-2 rounded-full ${ONLINE_STATE[option.key].dot}`} />}
                {option.label} <span className="tabular-nums">{counts[option.key]}</span>
              </button>
            );
          })}
        </div>
        <div className="lg:w-72 lg:shrink-0">
          <SearchInput value={search} onChange={setSearch} placeholder="Name, plate or phone" label="Search online drivers" />
        </div>
      </div>

      {online.isPending ? (
        <div role="status" aria-label="Loading live drivers" className="grid animate-pulse grid-cols-1 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="h-72 bg-subtle/60 sm:h-96 lg:h-[34rem]" />
          <div className="divide-y divide-border">{[0, 1, 2, 3].map((row) => <div key={row} className="h-20 bg-subtle/30" />)}</div>
        </div>
      ) : drivers.length === 0 ? (
        <EmptyState icon="car" title="No one is online right now">
          When drivers go online on Bolt they show up here with where they are. This checks again every {data?.refresh_seconds ?? 15} seconds.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="relative min-w-0 overflow-hidden border-b border-border lg:border-b-0 lg:border-r">
            <TrackingMap
              points={points}
              onSelect={selectById}
              fitKey={`${company ?? "all"}|${filter}|${search.trim()}`}
              focus={focus}
              className="h-72 sm:h-96 lg:h-[34rem]"
              label="Map of drivers online now"
              fallback="Every online driver is still listed beside the map."
            />
            <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-surface/95 px-2.5 py-1.5 text-[11px] shadow-card">
              {(["on_ride", "waiting", "on_break"] as const).map((state) => (
                <span key={state} className="inline-flex items-center gap-1.5">
                  <span aria-hidden className={`size-2 rounded-full ${ONLINE_STATE[state].dot}`} />
                  {ONLINE_STATE[state].short}
                </span>
              ))}
            </div>
          </div>
          <div className="flex min-h-0 min-w-0 flex-col">
            {visible.length === 0 ? (
              <EmptyState icon="search" title="No drivers match" action={<Button variant="secondary" onClick={() => { setFilter("ALL"); setSearch(""); }}>Show everyone</Button>}>
                Try a different search or status.
              </EmptyState>
            ) : (
              <ul ref={list} className="divide-y divide-border overflow-y-auto lg:max-h-[34rem]" aria-label="Drivers online now">
                {visible.map((driver) => (
                  <DriverItem key={driver.bolt_uuid} driver={driver} selected={selected === driver.bolt_uuid} showCompany={showCompany} now={clock} onSelect={() => choose(driver)} />
                ))}
              </ul>
            )}
            {withoutLocation > 0 && visible.length > 0 && (
              <p className="border-t border-border px-4 py-2.5 text-xs text-muted">
                {withoutLocation} {withoutLocation === 1 ? "driver isn't" : "drivers aren't"} on the map because Bolt didn&apos;t share a location.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
