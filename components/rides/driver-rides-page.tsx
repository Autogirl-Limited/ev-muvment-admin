"use client";

import Link from "next/link";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { EmptyState, ErrorState, Icon } from "@/components/dashboard/screen-kit";
import { Button } from "@/components/ui/button";
import { downloadConfirm, periodWords, useConfirm } from "@/components/ui/use-confirm";
import { ApiError } from "@/lib/api/browser";
import { CompanyPicker } from "@/components/bolt-variance/companies";
import { exportRides, getDriverRidesOverview, type DriverRidesOverview } from "@/lib/api/bolt-rides";
import { downloadBlob } from "@/lib/export/spreadsheet";
import { naira } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

import { Card, count, DailyChart, dayLabel, errorMessage, Gap, HourlyChart, RangeNav, SettlementSplit, Tile, useRideRange, VarianceChip } from "./ride-parts";
import { RideFacts, RideTiles, SyncLine } from "./rides-page";
import { RidesBrowser } from "./rides-browser";

const MATCH_LABEL: Record<string, string> = {
  NONE: "Not linked",
  EMAIL: "Matched by email",
  LOTGRIDS_EMAIL: "Matched by LotGrids email",
  PHONE: "Matched by phone",
  MANUAL: "Linked by an admin",
};

function DvaSection({ dva, loading }: { dva: DriverRidesOverview["dva"] | undefined; loading: boolean }) {
  if (loading || !dva) return <div className="h-40 animate-pulse rounded-2xl bg-subtle" />;
  if (!dva.available) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
        <Icon name="unlink" className="mt-0.5 size-4 shrink-0" />
        <span>
          This Bolt account isn&apos;t linked to one of our drivers, so their cash can&apos;t be checked against a DVA.{" "}
          <Link href="/bolt-variance?view=drivers" className="font-medium underline">
            Link it on Bolt vs DVA
          </Link>
          .
        </span>
      </div>
    );
  }
  const days = dva.days.filter((day) => day.cash > 0 || day.dva_amount > 0);
  return (
    <Card
      title="Cash vs DVA"
      subtitle="Cash collected on Bolt compared with what reached their DVA, day by day"
      action={<VarianceChip status={dva.status} />}
    >
      <dl className="grid grid-cols-3 gap-2">
        {[
          { label: "Bolt cash", value: naira(dva.cash) },
          { label: "Paid into DVA", value: naira(dva.dva_amount) },
        ].map((item) => (
          <div key={item.label} className="@container min-w-0 rounded-xl bg-subtle/70 px-3 py-2.5">
            <dt className="text-xs text-muted">{item.label}</dt>
            <dd className="truncate text-[clamp(0.875rem,11cqi,1.125rem)] font-semibold tabular-nums" title={item.value}>{item.value}</dd>
          </div>
        ))}
        <div className="@container min-w-0 rounded-xl bg-subtle/70 px-3 py-2.5">
          <dt className="text-xs text-muted">Gap</dt>
          <dd className="truncate text-[clamp(0.875rem,11cqi,1.125rem)]">
            <Gap value={dva.variance} status={dva.status} />
          </dd>
        </div>
      </dl>
      {days.length === 0 ? (
        <p className="mt-3 rounded-xl bg-subtle/60 px-4 py-3 text-sm text-muted">No cash rides or DVA payments in this period.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border sm:hidden">
            {days.map((day) => (
              <li key={day.day} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium">{dayLabel(day.day)}</span>
                  <span className="block text-xs text-muted tabular-nums">
                    Bolt {naira(day.cash)} · DVA {naira(day.dva_amount)}
                  </span>
                </span>
                <Gap value={day.variance} status={day.status} className="shrink-0" />
              </li>
            ))}
          </ul>
          <div className="mt-3 hidden overflow-x-auto rounded-xl border border-border sm:block">
            <table className="w-full whitespace-nowrap text-sm">
              <thead className="bg-subtle/70 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Day</th>
                  <th className="px-3 py-2 text-right font-medium">Cash rides</th>
                  <th className="px-3 py-2 text-right font-medium">Bolt cash</th>
                  <th className="px-3 py-2 text-right font-medium">DVA</th>
                  <th className="px-3 py-2 text-right font-medium">Gap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {days.map((day) => (
                  <tr key={day.day}>
                    <td className="px-3 py-2">{dayLabel(day.day)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted">{day.cash_rides}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{naira(day.cash)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {naira(day.dva_amount)}
                      <span className="ml-1 text-xs text-muted">({day.dva_transfers})</span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Gap value={day.variance} status={day.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

export function DriverRidesPage({ driverKey }: { driverKey: string }) {
  const user = useCurrentUser();
  const isStaff = user.user_type === "ADMIN" || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const period = useRideRange();
  const { range } = period;

  const overview = useQuery({
    queryKey: queryKeys.boltRides.driver(driverKey, range),
    queryFn: ({ signal }) => getDriverRidesOverview(driverKey, range, signal),
    enabled: isStaff,
    placeholderData: keepPreviousData,
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 2,
    ...CACHE.live,
  });
  const { confirm, dialog } = useConfirm();
  const download = useMutation({
    mutationFn: (format: "xlsx" | "csv") => exportRides({ ...range, driver: driverKey, format }),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
  });

  if (!isStaff) return <AccessDenied />;
  if (overview.error instanceof ApiError && overview.error.status === 403) return <AccessDenied />;

  const data = overview.data;
  const driver = data?.driver;
  const summary = data?.summary;
  const loading = overview.isPending;
  const backLink = (
    <Link href={`/rides?view=drivers${period.isDefault ? "" : `&from=${range.dateFrom}&to=${range.dateTo}`}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-foreground">
      <Icon name="arrowLeft" className="size-4" />
      Rides by driver
    </Link>
  );

  if (overview.error instanceof ApiError && overview.error.status === 404) {
    return (
      <div>
        {backLink}
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <EmptyState icon="user" title="Driver not found">
            There&apos;s no driver or Bolt account for this link.
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div>
      {backLink}

      <header className="mb-5 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-lg font-semibold text-brand sm:size-14 sm:text-xl">
            {driver ? driver.name.charAt(0).toUpperCase() : ""}
          </span>
          <div className="min-w-0">
            {driver ? (
              <>
                <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{driver.name}</h1>
                <p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">
                  {[driver.plate_number, driver.username ? `@${driver.username}` : null, driver.phone].filter(Boolean).join(" · ") || "Bolt account"}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {driver.linked ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">
                      <Icon name="link" className="size-3" />
                      Linked driver
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      <Icon name="unlink" className="size-3" />
                      Not linked
                    </span>
                  )}
                  {driver.bolt_accounts.map((account) => (
                    <span
                      key={account.uuid}
                      title={[account.email, account.phone, MATCH_LABEL[account.match_method]].filter(Boolean).join(" · ")}
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs text-muted"
                    >
                      <Icon name="bolt" className="size-3 shrink-0" />
                      <span className="truncate">Bolt: {account.name ?? account.phone ?? "account"}</span>
                    </span>
                  ))}
                  {driver.linked && driver.bolt_accounts.length === 0 && <span className="rounded-full bg-subtle px-2 py-0.5 text-xs text-muted">No Bolt account linked</span>}
                </div>
              </>
            ) : (
              <>
                <div className="h-7 w-48 animate-pulse rounded bg-subtle" />
                <div className="mt-2 h-4 w-32 animate-pulse rounded bg-subtle" />
              </>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
          {driver?.user_id && (
            <Link
              href={`/drivers/${driver.user_id}`}
              className="col-span-2 inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-border bg-surface px-4 text-sm font-medium transition hover:bg-subtle pointer-coarse:h-11 sm:col-span-1"
            >
              <Icon name="user" className="size-4" />
              Driver profile
            </Link>
          )}
          <Button variant="secondary" disabled={!summary || summary.totals.requests === 0} loading={download.isPending && download.variables === "csv"} onClick={() => confirm(downloadConfirm({ format: "csv", what: <>{driver ? `${driver.name}'s` : "this driver's"} rides from <strong className="text-foreground">{periodWords(range.dateFrom, range.dateTo)}</strong></>, action: () => download.mutateAsync("csv") }))}>
            CSV
          </Button>
          <Button disabled={!summary || summary.totals.requests === 0} loading={download.isPending && download.variables === "xlsx"} onClick={() => confirm(downloadConfirm({ format: "xlsx", what: <>{driver ? `${driver.name}'s` : "this driver's"} rides from <strong className="text-foreground">{periodWords(range.dateFrom, range.dateTo)}</strong></>, action: () => download.mutateAsync("xlsx") }))}>
            <Icon name="download" className="size-4" />
            Excel
          </Button>
{dialog}        </div>
      </header>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <RangeNav range={period} />
        <CompanyPicker value={period.company} onChange={period.setCompany} className="sm:w-64" />
      </div>

      {overview.isError && !data ? (
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={errorMessage(overview.error, "Something went wrong.")} onRetry={() => overview.refetch()} />
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${overview.isPlaceholderData ? "opacity-60" : ""}`} aria-busy={loading || overview.isPlaceholderData}>
          {summary && <SyncLine sync={summary.sync} />}
          <RideTiles summary={summary} loading={loading} />
          <RideFacts summary={summary} loading={loading} showDrivers={false} />
          <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            {period.span > 1 ? <DailyChart daily={summary?.daily} loading={loading} /> : <HourlyChart hourly={summary?.hourly} loading={loading} />}
            <SettlementSplit settlements={summary?.settlements} loading={loading} />
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <DvaSection dva={data?.dva} loading={loading} />
            {period.span > 1 && <HourlyChart hourly={summary?.hourly} loading={loading} />}
          </div>
          {summary && summary.totals.requests > 0 && summary.totals.fares > 0 && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Earned per day" value={naira(summary.totals.fares / Math.max(1, summary.daily.filter((d) => d.rides > 0).length))} loading={false}>
                over {count.format(summary.daily.filter((d) => d.rides > 0).length)} working {summary.daily.filter((d) => d.rides > 0).length === 1 ? "day" : "days"}
              </Tile>
              <Tile label="Rides per day" value={(summary.totals.finished / Math.max(1, summary.daily.filter((d) => d.rides > 0).length)).toFixed(1)} loading={false}>
                on days they drove
              </Tile>
              <Tile label="Tips" value={naira(summary.totals.tips)} loading={false}>
                from riders
              </Tile>
              <Tile label="Cancellation fees" value={naira(summary.totals.cancellation_fees)} loading={false}>
                {count.format(summary.totals.cancelled + summary.totals.no_show)} cancelled or no-show
              </Tile>
            </div>
          )}
          <RidesBrowser range={range} driver={driverKey} summary={summary} title="Their rides" />
        </div>
      )}
    </div>
  );
}
