"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import { CompanyPicker } from "@/components/bolt-variance/companies";
import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { downloadConfirm, periodWords, useConfirm } from "@/components/ui/use-confirm";
import { Select } from "@/components/ui/select";
import { ApiError } from "@/lib/api/browser";
import { exportRides, getRideDrivers, getRidesSummary, type DriverSort, type RideSummary } from "@/lib/api/bolt-rides";
import { downloadBlob } from "@/lib/export/spreadsheet";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { formatRelative, naira } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

import {
  Categories,
  count,
  DailyChart,
  driverHref,
  errorMessage,
  HourlyChart,
  minutes,
  percent,
  RangeNav,
  SETTLEMENT,
  SettlementSplit,
  Swatch,
  Tile,
  TopDrivers,
  useRideRange,
  when,
} from "./ride-parts";
import { OnlinePanel, OnlineStrip } from "./online-drivers";
import { RidesBrowser } from "./rides-browser";

type Range = { dateFrom: string; dateTo: string };

export function SyncLine({ sync }: { sync: RideSummary["sync"] }) {
  if (!sync.configured) {
    return (
      <Alert tone="info">
        <strong className="font-semibold">Bolt isn&apos;t connected yet.</strong> Rides appear here once the Bolt Fleet API keys are set on the server.
      </Alert>
    );
  }
  return (
    <p className="flex items-start gap-2 text-xs text-muted">
      <span aria-hidden className="mt-1 inline-flex size-2 shrink-0 rounded-full bg-success" />
      <span>
        {sync.last_success_at ? `Synced from Bolt ${formatRelative(sync.last_success_at)}` : "Not synced from Bolt yet"}
        {sync.synced_through && ` · rides complete up to ${when(sync.synced_through)}`}
      </span>
    </p>
  );
}

function share(summary: RideSummary | undefined, key: "DVA" | "BOLT" | "TERMINAL") {
  return summary?.settlements.find((s) => s.settlement === key) ?? { rides: 0, fares: 0, share: null };
}

/** The headline tiles, shared with the driver page. */
export function RideTiles({ summary, loading }: { summary: RideSummary | undefined; loading: boolean }) {
  const t = summary?.totals;
  const cash = share(summary, "DVA");
  const bolt = share(summary, "BOLT");
  const terminal = share(summary, "TERMINAL");
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="Finished rides" value={count.format(t?.finished ?? 0)} loading={loading}>
        of {count.format(t?.requests ?? 0)} requests · {percent(t?.completion_rate)} completed
      </Tile>
      <Tile label="Fares" value={naira(t?.fares ?? 0)} tone="brand" loading={loading}>
        {t?.avg_fare != null ? `${naira(t.avg_fare)} a ride` : "No finished rides"}
        {t && t.tips > 0 ? ` · ${naira(t.tips)} tips` : ""}
      </Tile>
      <Tile label="Cash · due in DVA" value={naira(cash.fares)} loading={loading} icon={<Swatch className={SETTLEMENT.DVA.swatch} />}>
        {count.format(cash.rides)} cash {cash.rides === 1 ? "ride" : "rides"} · {percent(cash.share)}
      </Tile>
      <Tile label="Paid on Bolt" value={naira(bolt.fares)} loading={loading} icon={<Swatch className={SETTLEMENT.BOLT.swatch} />}>
        {count.format(bolt.rides)} in-app · {percent(bolt.share)}
        {terminal.rides > 0 ? ` · ${naira(terminal.fares)} terminal` : ""}
      </Tile>
    </div>
  );
}

export function RideFacts({ summary, loading, showDrivers = true }: { summary: RideSummary | undefined; loading: boolean; showDrivers?: boolean }) {
  const t = summary?.totals;
  const facts = [
    ...(showDrivers ? [{ icon: "users" as const, label: "Active drivers", value: count.format(t?.active_drivers ?? 0) }] : []),
    { icon: "mapPin" as const, label: "Distance", value: `${count.format(Math.round(t?.distance_km ?? 0))} km`, sub: t?.avg_distance_km != null ? `${t.avg_distance_km.toFixed(1)} km a ride` : undefined },
    { icon: "clock" as const, label: "Average trip", value: t?.avg_duration_minutes != null ? (minutes(t.avg_duration_minutes * 60) ?? "–") : "–" },
    { icon: "trophy" as const, label: "Rider rating", value: t?.avg_rating != null ? `${t.avg_rating.toFixed(2)} ★` : "–", sub: t ? `${count.format(t.rated_rides)} rated` : undefined },
    { icon: "x" as const, label: "Cancelled / no-show", value: count.format((t?.cancelled ?? 0) + (t?.no_show ?? 0)), sub: t && t.cancellation_fees > 0 ? `${naira(t.cancellation_fees)} in fees` : undefined },
  ];
  return (
    <dl className="flex flex-wrap gap-px overflow-hidden rounded-2xl border border-border bg-border shadow-card">
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0 flex-1 basis-[9.5rem] bg-surface px-4 py-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <Icon name={fact.icon} className="size-3.5 shrink-0" />
            {fact.label}
          </dt>
          {loading ? (
            <dd className="mt-1.5 h-5 w-16 animate-pulse rounded bg-subtle" />
          ) : (
            <dd className="mt-0.5 truncate text-base font-semibold tabular-nums">
              {fact.value}
              {fact.sub && <span className="ml-1.5 text-xs font-normal text-muted">{fact.sub}</span>}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- drivers tab

const DRIVER_SORTS: Array<{ value: DriverSort; label: string }> = [
  { value: "FARES", label: "Most fares" },
  { value: "RIDES", label: "Most rides" },
  { value: "CASH", label: "Most cash" },
  { value: "NAME", label: "Name A–Z" },
];

function DriversTab({ range }: { range: Range & { company?: number } }) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<DriverSort>("FARES");
  const term = useDebounced(search).trim();
  const params = { ...range, search: term || undefined, sort };
  const drivers = useQuery({
    queryKey: queryKeys.boltRides.drivers(params),
    queryFn: ({ signal }) => getRideDrivers(params, signal),
    placeholderData: keepPreviousData,
    ...CACHE.live,
  });
  const list = drivers.data ?? [];

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
        <h2 className="text-sm font-semibold">
          Drivers with rides
          {drivers.data && <span className="font-normal text-muted"> · {count.format(list.length)}</span>}
        </h2>
        <div className="grid gap-2 sm:grid-cols-[1fr_12rem] lg:w-[30rem]">
          <SearchInput value={search} onChange={setSearch} placeholder="Name, phone or plate" label="Search drivers" />
          <Select label="Sort drivers" hideLabel value={sort} onChange={(event) => setSort(event.target.value as DriverSort)}>
            {DRIVER_SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {drivers.isPending ? (
        <div role="status" aria-label="Loading drivers" className="animate-pulse divide-y divide-border">
          {[0, 1, 2, 3, 4].map((row) => <div key={row} className="h-16 bg-subtle/40" />)}
        </div>
      ) : drivers.isError && !drivers.data ? (
        <ErrorState message={errorMessage(drivers.error, "Couldn't load drivers.")} onRetry={() => drivers.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={term ? "search" : "car"} title={term ? "No drivers match" : "No rides in this period"}>
          {term ? "Try another name, phone or plate." : "Drivers appear here once they have rides on Bolt."}
        </EmptyState>
      ) : (
        <div className={`transition-opacity ${drivers.isPlaceholderData ? "opacity-60" : ""}`}>
          <table className="hidden w-full text-sm lg:table">
            <thead className="whitespace-nowrap bg-subtle/70 text-xs uppercase text-muted">
              <tr>
                <th className="px-5 py-3 text-left font-semibold">Driver</th>
                <th className="px-3 py-3 text-right font-semibold">Rides</th>
                <th className="px-3 py-3 text-right font-semibold">Fares</th>
                <th className="px-3 py-3 text-right font-semibold">Cash → DVA</th>
                <th className="px-3 py-3 text-right font-semibold">Paid on Bolt</th>
                <th className="px-3 py-3 text-right font-semibold">Rating</th>
                <th className="px-5 py-3 text-right font-semibold">Last ride</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((d) => (
                <tr key={d.key} className="group relative transition hover:bg-subtle/50">
                  <td className="px-5 py-3">
                    <Link href={driverHref(d.key, range)} className="font-medium after:absolute after:inset-0 focus-visible:outline-none group-focus-within:underline">
                      {d.name}
                    </Link>
                    <p className="text-xs text-muted">
                      {[d.plate_number, d.username ? `@${d.username}` : d.phone].filter(Boolean).join(" · ") || "Bolt only"}
                      {!d.linked && <span className="ml-1.5 rounded-full bg-amber-400/15 px-1.5 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300">Not linked</span>}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {count.format(d.rides)}
                    <span className="block text-xs text-muted">{percent(d.completion_rate)} done</span>
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{naira(d.fares)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {naira(d.cash)}
                    <span className="block text-xs text-muted">{count.format(d.cash_rides)} rides</span>
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{naira(d.non_cash)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{d.avg_rating != null ? `${d.avg_rating.toFixed(2)} ★` : "–"}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-muted">{d.last_ride_at ? formatRelative(d.last_ride_at) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-border lg:hidden">
            {list.map((d) => (
              <li key={d.key}>
                <Link href={driverHref(d.key, range)} className="block px-4 py-3.5 transition active:bg-subtle/60 sm:px-5">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium [overflow-wrap:anywhere]">{d.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {d.plate_number ?? d.phone ?? "Bolt only"}
                        {!d.linked ? " · not linked" : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-semibold tabular-nums">{naira(d.fares)}</span>
                      <span className="block text-xs text-muted">{count.format(d.rides)} rides</span>
                    </span>
                  </span>
                  <span className="mt-2 grid grid-cols-3 gap-2 text-xs">
                    <span className="min-w-0">
                      <span className="block text-muted">Cash → DVA</span>
                      <span className="font-medium tabular-nums">{naira(d.cash)}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block text-muted">On Bolt</span>
                      <span className="font-medium tabular-nums">{naira(d.non_cash)}</span>
                    </span>
                    <span className="min-w-0 text-right">
                      <span className="block text-muted">Rating</span>
                      <span className="font-medium tabular-nums">{d.avg_rating != null ? `${d.avg_rating.toFixed(1)} ★` : "–"}</span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- page

export function RidesPage() {
  const user = useCurrentUser();
  const isStaff = user.user_type === "ADMIN" || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const period = useRideRange();
  const { url, range } = period;
  const viewParam = url.get("view");
  const view = viewParam === "drivers" || viewParam === "online" ? viewParam : "rides";

  const summary = useQuery({
    queryKey: queryKeys.boltRides.summary(range),
    queryFn: ({ signal }) => getRidesSummary(range, signal),
    enabled: isStaff && view !== "online",
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    ...CACHE.live,
  });
  const { confirm, dialog } = useConfirm();
  const download = useMutation({
    mutationFn: (format: "xlsx" | "csv") => exportRides({ ...range, format }),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
  });

  if (!isStaff) return <AccessDenied />;
  if (summary.error instanceof ApiError && summary.error.status === 403) return <AccessDenied />;

  const data = summary.data;
  const loading = summary.isPending;
  const noRides = !!data && data.totals.requests === 0;

  return (
    <div>
      <ConfigPageHeader
        showBackLink={false}
        icon="car"
        title="Rides"
        description="Every ride on Bolt: who drove it, where it went, how the rider paid and whether cash reached us through the driver's DVA."
        actions={
          view === "online" ? undefined : (
          <>
            <Button variant="secondary" disabled={!data || noRides} loading={download.isPending && download.variables === "csv"} onClick={() => confirm(downloadConfirm({ format: "csv", what: <>every ride from <strong className="text-foreground">{periodWords(range.dateFrom, range.dateTo)}</strong></>, action: () => download.mutateAsync("csv") }))}>
              CSV
            </Button>
            <Button disabled={!data || noRides} loading={download.isPending && download.variables === "xlsx"} onClick={() => confirm(downloadConfirm({ format: "xlsx", what: <>every ride from <strong className="text-foreground">{periodWords(range.dateFrom, range.dateTo)}</strong></>, action: () => download.mutateAsync("xlsx") }))}>
              <Icon name="download" className="size-4" />
              Excel
            </Button>
{dialog}          </>
          )
        }
      />

      <div className="mb-5 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div role="tablist" aria-label="View" className="grid w-full grid-cols-3 gap-1 rounded-xl border border-border bg-subtle/60 p-1 sm:inline-grid sm:w-auto">
          {(["rides", "drivers", "online"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => url.set({ view: key === "rides" ? null : key })}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition pointer-coarse:py-2.5 ${view === key ? "bg-surface text-foreground shadow-card" : "text-muted hover:text-foreground"}`}
            >
              {key === "rides" ? "All rides" : key === "drivers" ? "By driver" : (
                <span className="inline-flex items-center justify-center gap-1.5">
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
                  <span className="sm:hidden">Online</span>
                  <span className="hidden sm:inline">Online now</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end md:ml-auto">
          {view !== "online" && <RangeNav range={period} />}
          <CompanyPicker value={period.company} onChange={period.setCompany} className="sm:w-60" />
        </div>
      </div>

      {view === "online" ? (
        <OnlinePanel company={period.company} />
      ) : summary.isError && !data ? (
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={errorMessage(summary.error, "Something went wrong.")} onRetry={() => summary.refetch()} />
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${summary.isPlaceholderData ? "opacity-60" : ""}`} aria-busy={loading || summary.isPlaceholderData}>
          {data && <SyncLine sync={data.sync} />}
          {data?.sync.configured && <OnlineStrip company={period.company} onOpen={() => url.set({ view: "online" })} />}
          <RideTiles summary={data} loading={loading} />

          {view === "drivers" ? (
            <DriversTab range={range} />
          ) : (
            <>
              <RideFacts summary={data} loading={loading} />
              <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                {period.span > 1 ? <DailyChart daily={data?.daily} loading={loading} /> : <HourlyChart hourly={data?.hourly} loading={loading} />}
                <SettlementSplit settlements={data?.settlements} loading={loading} />
              </div>
              <div className={`grid gap-5 md:grid-cols-2 ${period.span > 1 ? "xl:grid-cols-3" : ""}`}>
                {period.span > 1 && <HourlyChart hourly={data?.hourly} loading={loading} className="md:col-span-2 xl:col-span-1" />}
                <TopDrivers drivers={data?.top_drivers} loading={loading} range={range} />
                <Categories categories={data?.categories} loading={loading} />
              </div>
              <RidesBrowser range={range} summary={data} title="All rides" />
            </>
          )}
        </div>
      )}
    </div>
  );
}
