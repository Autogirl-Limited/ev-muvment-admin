"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput, SkeletonRows } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton, DriverLink } from "@/components/people/people-parts";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { BulkCreditDialog } from "@/components/wallet/bulk-credit-dialog";
import { ApiError } from "@/lib/api/browser";
import { type DriverOption, listDriverOptions } from "@/lib/api/configuration";
import type { Paginated } from "@/lib/api/staff";
import {
  getTopupPreview,
  getWalletAllocation,
  getWalletStats,
  isAmbiguousLotGridsTimeout,
  listWalletAllocations,
  recordFreeGrant,
  retryWalletAllocation,
  type AllocationStatus,
  type AllocationType,
  type WalletAllocation,
} from "@/lib/api/wallet";
import { LAGOS, formatDateTime, fullName, naira } from "@/lib/format";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { useNow } from "@/lib/hooks/use-now";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { queryKeys } from "@/lib/query/keys";
import { useFleetBalance } from "@/lib/query/lotgrids";
import { useCurrentUser } from "@/lib/query/user";
import { useDriverDirectory } from "@/lib/query/users";
import { useToast } from "@/components/ui/toast";

const STATUSES: AllocationStatus[] = ["PENDING_PAYMENT", "AWAITING_ALLOCATION", "COMPLETED", "CANCELLED", "EXPIRED"];
const TYPES: AllocationType[] = ["PAID_TOPUP", "FREE_GRANT"];
const PAGE_SIZE = 20;

const STATUS_LABELS: Record<AllocationStatus, string> = {
  PENDING_PAYMENT: "Pending payment",
  AWAITING_ALLOCATION: "Awaiting allocation",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

const TYPE_LABELS: Record<AllocationType, string> = {
  PAID_TOPUP: "Paid top-up",
  FREE_GRANT: "Free grant",
};

function lagosDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: LAGOS, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function labelStatus(status: AllocationStatus) {
  return STATUS_LABELS[status];
}

function statusTone(status: AllocationStatus) {
  if (status === "COMPLETED") return "success" as const;
  if (status === "CANCELLED" || status === "EXPIRED") return "danger" as const;
  if (status === "AWAITING_ALLOCATION") return "brand" as const;
  return "neutral" as const;
}

function amountCell(amount: number) {
  return <span className="tabular-nums font-semibold">{naira(amount)}</span>;
}

function driverLabel(driver?: DriverOption | null) {
  return driver ? fullName(driver) : "";
}

function shortId(id: string) {
  return id.slice(0, 8);
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function EVWalletPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const url = useUrlState();
  const queryClient = useQueryClient();
  const [freeGrantOpen, setFreeGrantOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [retryTarget, setRetryTarget] = useState<WalletAllocation | null>(null);

  const allDates = url.get("range") === "all";
  const dateFrom = allDates ? "" : url.get("dateFrom") || lagosDate();
  const dateTo = allDates ? "" : url.get("dateTo") || lagosDate();
  const status = url.get("status") as AllocationStatus | "";
  const type = url.get("type") as AllocationType | "";
  const userId = url.get("userId");

  const statsFilters = useMemo(
    () => ({ userId: userId || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined }),
    [dateFrom, dateTo, userId],
  );
  const ledgerFilters = useMemo(
    () => ({
      page: url.page,
      page_size: PAGE_SIZE,
      status: STATUSES.includes(status as AllocationStatus) ? (status as AllocationStatus) : undefined,
      type: TYPES.includes(type as AllocationType) ? (type as AllocationType) : undefined,
      userId: userId || undefined,
    }),
    [status, type, url.page, userId],
  );

  const statsQuery = useQuery({
    queryKey: queryKeys.walletAllocations.stats(statsFilters),
    queryFn: ({ signal }) => getWalletStats(statsFilters, signal),
  });

  const queueQuery = useQuery({
    queryKey: queryKeys.walletAllocations.queue,
    queryFn: ({ signal }) => listWalletAllocations({ page: 1, page_size: 100, status: "AWAITING_ALLOCATION" }, signal),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  const ledgerQuery = useQuery({
    queryKey: queryKeys.walletAllocations.list(ledgerFilters),
    queryFn: ({ signal }) => listWalletAllocations(ledgerFilters, signal),
    enabled: isAdmin,
  });

  // The full roster plus any deleted driver on show, so every name resolves.
  const driverMap: Map<string, DriverOption> = useDriverDirectory(
    [...(ledgerQuery.data?.items ?? []), ...(queueQuery.data?.items ?? [])].map((allocation) => allocation.user_id).concat(userId || []),
    isAdmin,
  );
  const queue = useMemo(
    () => [...(queueQuery.data?.items ?? [])].sort((a, b) => new Date(a.paid_at ?? a.created_at).getTime() - new Date(b.paid_at ?? b.created_at).getTime()),
    [queueQuery.data],
  );
  const queueTotal = queue.reduce((sum, allocation) => sum + allocation.amount, 0);
  const fleet = useFleetBalance(isAdmin);

  const refreshWallet = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.walletAllocations.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
    // Grants and retries draw on the fleet wallet.
    queryClient.invalidateQueries({ queryKey: queryKeys.lotgrids.all });
  };

  const applyRange = ({ from, to }: { from: string; to: string }) => {
    if (!from) return url.set({ range: "all", dateFrom: null, dateTo: null });
    url.set({ range: null, dateFrom: from, dateTo: to });
  };

  return (
    <div className="min-w-0">
      <ConfigPageHeader
        title="EV Wallet"
        icon="bolt"
        showBackLink={false}
        description="Track wallet credits, free grants and paid top-ups. Credit is sent to LotGrids automatically; only failed allocations need attention."
        actions={
          <>
            <DateRangePicker compact align="end" from={dateFrom} to={dateTo} onApply={applyRange} className="min-w-full sm:min-w-0 sm:w-72" />
            {isAdmin && (
              <Button variant="secondary" onClick={() => setFreeGrantOpen(true)}>
                <Icon name="user" className="size-4" />
                Free grant
              </Button>
            )}
            {isAdmin && (
              <Button onClick={() => setBulkOpen(true)}>
                <Icon name="users" className="size-4" />
                Bulk credit
              </Button>
            )}
          </>
        }
      />

      {statsQuery.isError ? (
        <ErrorState message={errorMessage(statsQuery.error, "Wallet stats are unavailable.")} onRetry={() => statsQuery.refetch()} />
      ) : (
        <section className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Total credited" value={statsQuery.isLoading ? "..." : naira(statsQuery.data?.total_credited ?? 0)} hint={`${statsQuery.data?.total_count ?? 0} allocations`} />
          <StatCard label="Pending" value={statsQuery.isLoading ? "..." : naira(statsQuery.data?.pending_amount ?? 0)} hint={`${statsQuery.data?.pending_count ?? 0} waiting`} />
          <StatCard label="Free grants" value={statsQuery.isLoading ? "..." : naira(statsQuery.data?.total_free_grants ?? 0)} hint={userId ? "Selected driver" : `${statsQuery.data?.unique_drivers ?? 0} drivers`} />
          <StatCard label="kWh allocated" value={statsQuery.isLoading ? "..." : `${(statsQuery.data?.total_kwh_allocated ?? 0).toLocaleString()} kWh`} hint={`Avg ${naira(statsQuery.data?.average_topup_amount ?? 0)}`} />
        </section>
      )}

      {!isAdmin && (
        <Alert>
          Your role can view EV Wallet performance stats. Admin-only failed allocations, ledger details, free grants and retries are hidden.
        </Alert>
      )}

      {isAdmin && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)]">
          <AllocationQueue
            allocations={queue}
            total={queueTotal}
            fleetBalance={fleet.data?.wallet_balance}
            fleetSandbox={fleet.data?.sandbox}
            loading={queueQuery.isLoading}
            error={queueQuery.error}
            driverMap={driverMap}
            onReload={() => queueQuery.refetch()}
            onRetry={setRetryTarget}
          />
          <Ledger
            data={ledgerQuery.data}
            loading={ledgerQuery.isLoading}
            error={ledgerQuery.error}
            status={status}
            type={type}
            driverId={userId}
            driverMap={driverMap}
            onRetry={() => ledgerQuery.refetch()}
            onPage={(page) => url.set({ page })}
            onFilter={(updates) => url.set(updates)}
            onOpen={setDetailId}
          />
        </div>
      )}

      {isAdmin && <BulkCreditDialog open={bulkOpen} onClose={() => setBulkOpen(false)} />}
      {isAdmin && <FreeGrantDialog open={freeGrantOpen} onClose={() => setFreeGrantOpen(false)} onChanged={refreshWallet} />}
      {isAdmin && <AllocationDetail id={detailId} onClose={() => setDetailId(null)} driver={detailId ? driverMap.get(ledgerQuery.data?.items.find((item) => item.id === detailId)?.user_id ?? "") : undefined} />}
      {isAdmin && <RetryAllocationDialog allocation={retryTarget} onClose={() => setRetryTarget(null)} onChanged={refreshWallet} />}
    </div>
  );
}

function AllocationQueue({
  allocations,
  total,
  fleetBalance,
  fleetSandbox,
  loading,
  error,
  driverMap,
  onReload,
  onRetry,
}: {
  allocations: WalletAllocation[];
  total: number;
  /** LotGrids fleet wallet; `undefined` while loading or unavailable. */
  fleetBalance?: number;
  fleetSandbox?: boolean;
  loading: boolean;
  error: unknown;
  driverMap: Map<string, DriverOption>;
  onReload: () => void;
  onRetry: (allocation: WalletAllocation) => void;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface">
      <div className="border-b border-border p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Failed allocations</h2>
            <p className="mt-1 text-sm text-muted">Paid top-ups that LotGrids didn&apos;t accept. Fix the cause (usually the fleet wallet balance), then retry. Oldest first.</p>
          </div>
          <Badge tone="brand">{naira(total)}</Badge>
        </div>
        <Link
          href="/configurations/lotgrids"
          className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-subtle/70 px-3 py-2 text-sm transition hover:bg-subtle"
        >
          <span className="text-muted">Fleet wallet{fleetSandbox ? " (sandbox)" : ""}</span>
          <span className="font-semibold tabular-nums">{fleetBalance === undefined ? "-" : naira(fleetBalance)}</span>
        </Link>
        {fleetBalance !== undefined && allocations.length > 0 && fleetBalance < total && (
          <p className="mt-2 text-xs text-danger">
            {naira(total - fleetBalance)} short of covering these. Fund the fleet wallet on the LotGrids Partner Dashboard before retrying.
          </p>
        )}
      </div>
      {loading ? (
        <SkeletonRows rows={4} columns={2} />
      ) : error ? (
        <ErrorState message={errorMessage(error, "Failed allocations unavailable.")} onRetry={onReload} />
      ) : allocations.length === 0 ? (
        <EmptyState icon="check" title="Nothing needs attention">Paid top-ups are allocated to LotGrids automatically. Any that fail will appear here.</EmptyState>
      ) : (
        <div className="divide-y divide-border">
          {allocations.map((allocation) => {
            const driver = driverMap.get(allocation.user_id);
            return (
              <div key={allocation.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold"><DriverLink id={allocation.user_id}>{driver ? driverLabel(driver) : `Driver ${shortId(allocation.user_id)}`}</DriverLink></p>
                    <p className="mt-1 text-xs text-muted">{allocation.paid_at ? `Paid ${formatDateTime(allocation.paid_at)}` : `Created ${formatDateTime(allocation.created_at)}`}</p>
                  </div>
                  {amountCell(allocation.amount)}
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-sm text-muted tabular-nums">{allocation.kwh_equivalent.toLocaleString()} kWh</span>
                  <Button onClick={() => onRetry(allocation)} className="h-9 px-3">Retry allocation</Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Ledger({
  data,
  loading,
  error,
  status,
  type,
  driverId,
  driverMap,
  onRetry,
  onPage,
  onFilter,
  onOpen,
}: {
  data: Paginated<WalletAllocation> | undefined;
  loading: boolean;
  error: unknown;
  status: string;
  type: string;
  driverId: string;
  driverMap: Map<string, DriverOption>;
  onRetry: () => void;
  onPage: (page: number) => void;
  onFilter: (updates: Record<string, string | number | null>) => void;
  onOpen: (id: string) => void;
}) {
  const [driverPickerOpen, setDriverPickerOpen] = useState(false);
  const filtered = Boolean(status || type || driverId);
  const driverName = (id: string) => {
    const found = driverMap.get(id);
    return found ? driverLabel(found) : `Driver ${shortId(id)}`;
  };

  return (
    <section className="min-w-0 rounded-lg border border-border bg-surface">
      <div className="space-y-3 border-b border-border p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Wallet ledger</h2>
            <p className="mt-1 text-sm text-muted">Every free grant and paid top-up, newest first.</p>
          </div>
          {filtered && (
            <button
              type="button"
              onClick={() => onFilter({ status: null, type: null, userId: null, page: null })}
              className="shrink-0 rounded-md px-2 py-1 text-sm font-medium text-brand transition hover:bg-subtle"
            >
              Clear filters
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
          <Select label="Status" hideLabel value={status} onChange={(event) => onFilter({ status: event.target.value || null })}>
            <option value="">All statuses</option>
            {STATUSES.map((item) => <option key={item} value={item}>{labelStatus(item)}</option>)}
          </Select>
          <Select label="Type" hideLabel value={type} onChange={(event) => onFilter({ type: event.target.value || null })}>
            <option value="">All types</option>
            {TYPES.map((item) => <option key={item} value={item}>{TYPE_LABELS[item]}</option>)}
          </Select>
          <div className="col-span-2 flex min-w-0 md:col-span-1">
            <button
              type="button"
              onClick={() => setDriverPickerOpen(true)}
              className={`flex h-10 min-w-0 flex-1 items-center gap-2 border border-border bg-surface px-3 text-left text-sm transition hover:bg-subtle pointer-coarse:h-11 ${driverId ? "rounded-l-lg border-r-0" : "rounded-lg"}`}
            >
              <Icon name="user" className="size-4 shrink-0 text-muted" />
              <span className={`min-w-0 flex-1 truncate ${driverId ? "font-medium" : "text-muted"}`}>{driverId ? driverName(driverId) : "All drivers"}</span>
              <Icon name="search" className="size-4 shrink-0 text-muted" />
            </button>
            {driverId && (
              <button
                type="button"
                onClick={() => onFilter({ userId: null })}
                aria-label="Clear driver filter"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-r-lg border border-border text-muted transition hover:bg-subtle hover:text-foreground pointer-coarse:h-11 pointer-coarse:w-11"
              >
                <Icon name="x" className="size-4" />
              </button>
            )}
          </div>
        </div>
        {status === "EXPIRED" && <Alert tone="info">Expired allocations may still change after gateway reconciliation.</Alert>}
      </div>

      {loading ? (
        <SkeletonRows rows={6} columns={5} />
      ) : error ? (
        <ErrorState message={errorMessage(error, "Ledger unavailable.")} onRetry={onRetry} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState icon="bolt" title="No allocations found">Adjust the filters or date range to inspect a different slice.</EmptyState>
      ) : (
        <>
          {/* Phones: one tappable card per allocation, so nothing scrolls sideways. */}
          <ul className="divide-y divide-border md:hidden">
            {data.items.map((allocation) => (
              <li key={allocation.id}>
                <button
                  type="button"
                  onClick={() => onOpen(allocation.id)}
                  className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-subtle/60 active:bg-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand"
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full ${allocation.type === "FREE_GRANT" ? "bg-brand-soft text-brand" : "bg-subtle text-muted"}`}
                  >
                    <Icon name={allocation.type === "FREE_GRANT" ? "tag" : "wallet"} className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-semibold">{driverName(allocation.user_id)}</span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">{naira(allocation.amount)}</span>
                    </span>
                    <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-muted">
                      <span className="min-w-0 truncate">{TYPE_LABELS[allocation.type]} · {formatDateTime(allocation.created_at)}</span>
                      <span className="shrink-0 tabular-nums">{allocation.kwh_equivalent.toLocaleString()} kWh</span>
                    </span>
                    <span className="mt-2 flex">
                      <Badge dot tone={statusTone(allocation.status)}>{labelStatus(allocation.status)}</Badge>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-border bg-subtle/60 text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Driver</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((allocation) => (
                  <tr key={allocation.id} onClick={() => onOpen(allocation.id)} className="cursor-pointer transition hover:bg-subtle/70">
                    <td className="max-w-56 px-4 py-3">
                      <p className="truncate font-medium"><DriverLink id={allocation.user_id}>{driverName(allocation.user_id)}</DriverLink></p>
                      <p className="mt-0.5 font-mono text-xs text-muted">{shortId(allocation.id)}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{TYPE_LABELS[allocation.type]}</td>
                    <td className="px-4 py-3"><Badge tone={statusTone(allocation.status)}>{labelStatus(allocation.status)}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{amountCell(allocation.amount)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDateTime(allocation.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Pagination pagination={data?.pagination} noun="allocations" onPage={onPage} />
      <DriverPickerModal
        open={driverPickerOpen}
        onClose={() => setDriverPickerOpen(false)}
        onPick={(picked) => {
          onFilter({ userId: picked.id });
          setDriverPickerOpen(false);
        }}
      />
    </section>
  );
}

function DriverPickerModal({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (driver: DriverOption) => void }) {
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search.trim());
  const query = useQuery({
    queryKey: queryKeys.users.assignableDrivers(debounced),
    queryFn: ({ signal }) => listDriverOptions(debounced, signal),
    enabled: open,
  });

  return (
    <Modal open={open} onClose={onClose} title="Choose driver" size="lg">
      <SearchInput value={search} onChange={setSearch} placeholder="Search by driver name, username or phone" />
      <div className="max-h-[22rem] overflow-y-auto rounded-lg border border-border">
        {query.isLoading ? (
          <SkeletonRows rows={5} columns={2} />
        ) : query.data?.items.length ? (
          <div className="divide-y divide-border">
            {query.data.items.map((driver) => (
              <button key={driver.id} type="button" onClick={() => onPick(driver)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-subtle">
                <span>
                  <span className="block font-medium">{driverLabel(driver)}</span>
                  <span className="block text-sm text-muted">{driver.vehicle ? driver.vehicle.name : "No vehicle assigned"}</span>
                </span>
                {!driver.vehicle && <Badge tone="danger">No vehicle</Badge>}
              </button>
            ))}
          </div>
        ) : (
          <EmptyState icon="search" title="No drivers found" />
        )}
      </div>
    </Modal>
  );
}

/** Records a free grant. Pass `presetDriver` (e.g. from a driver page) to skip the driver search. */
export function FreeGrantDialog({ open, onClose, onChanged, presetDriver }: { open: boolean; onClose: () => void; onChanged: () => void; presetDriver?: DriverOption }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<DriverOption | null>(null);
  const driver = presetDriver ?? picked;
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A timed-out grant may have moved money already, so block another attempt until the admin has checked.
  const [ambiguous, setAmbiguous] = useState(false);
  const debounced = useDebounced(search.trim());
  const numericAmount = Math.floor(Number(amount));
  const fleet = useFleetBalance(open);
  const overFleet = fleet.data !== undefined && numericAmount > fleet.data.wallet_balance;

  const driversQuery = useQuery({
    queryKey: queryKeys.users.assignableDrivers(debounced),
    queryFn: ({ signal }) => listDriverOptions(debounced, signal),
    enabled: open && !presetDriver,
  });

  const previewQuery = useQuery({
    queryKey: ["wallet-topup-preview", numericAmount],
    queryFn: ({ signal }) => getTopupPreview(numericAmount, signal),
    enabled: open && Number.isFinite(numericAmount) && numericAmount > 0,
  });

  const grantMutation = useMutation({
    mutationFn: () => recordFreeGrant({ user_id: driver!.id, amount: numericAmount, notes: notes.trim() || undefined }),
    onSuccess: () => {
      toast.success("Free grant allocated and wallet credited.");
      queryClient.invalidateQueries({ queryKey: queryKeys.walletAllocations.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.lotgrids.all });
      onChanged();
      setConfirmOpen(false);
      onClose();
      setPicked(null);
      setAmount("");
      setNotes("");
      setError(null);
      setAmbiguous(false);
    },
    onError: (err) => {
      const message = errorMessage(err, "Could not allocate this grant.");
      if (err instanceof ApiError && err.status === 502 && isAmbiguousLotGridsTimeout(message)) {
        setAmbiguous(true);
        setError(`${message}. Do not retry yet: the money may already have moved. Check the driver's balance and the ledger first.`);
        // The transfer may have gone through; pull fresh balances and ledger.
        onChanged();
      } else {
        setError(message);
      }
      setConfirmOpen(false);
    },
  });

  const invalid = ambiguous || overFleet || !driver || !driver.vehicle || !Number.isFinite(numericAmount) || numericAmount <= 0 || notes.length > 500;

  return (
    <>
      <Modal
        open={open && !confirmOpen}
        onClose={
          grantMutation.isPending
            ? () => {}
            : () => {
                setAmbiguous(false);
                setError(null);
                onClose();
              }
        }
        title="Free grant"
        size="lg"
      >
        <div className="space-y-4">
          <Alert>Free grants move money from the LotGrids fleet wallet to the driver&apos;s LotGrids wallet and credit it here immediately. They cannot be reversed from this screen.</Alert>
          {presetDriver ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-subtle/50 px-4 py-3">
              <span>
                <span className="block font-medium">{driverLabel(presetDriver)}</span>
                <span className="block text-sm text-muted">{presetDriver.vehicle ? presetDriver.vehicle.name : "No vehicle assigned"}</span>
              </span>
              {!presetDriver.vehicle && <Badge tone="danger">No vehicle</Badge>}
            </div>
          ) : (
            <>
          <SearchInput value={search} onChange={setSearch} placeholder="Search driver" />
          <div className="max-h-48 overflow-y-auto rounded-lg border border-border">
            {driversQuery.isLoading ? (
              <SkeletonRows rows={3} columns={2} />
            ) : driversQuery.data?.items.length ? (
              <div className="divide-y divide-border">
                {driversQuery.data.items.map((item) => (
                  <button key={item.id} type="button" onClick={() => setPicked(item)} className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-subtle ${driver?.id === item.id ? "bg-brand-soft" : ""}`}>
                    <span>
                      <span className="block font-medium">{driverLabel(item)}</span>
                      <span className="block text-sm text-muted">{item.vehicle ? item.vehicle.name : "No vehicle assigned"}</span>
                    </span>
                    {!item.vehicle && <Badge tone="danger">No vehicle</Badge>}
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState icon="search" title="No drivers found" />
            )}
          </div>
            </>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-medium">
              Amount
              <input type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-brand focus:ring-3 focus:ring-brand/20" placeholder="Whole naira" />
            </label>
            <div className="rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
              <p className="text-muted">Preview</p>
              <p className="mt-1 font-semibold">{previewQuery.data ? `${previewQuery.data.kwh_equivalent.toLocaleString()} kWh at ${naira(previewQuery.data.rate_per_kwh, 2)}/kWh` : "Enter an amount"}</p>
            </div>
          </div>
          <p className="text-xs text-muted">
            Fleet wallet{fleet.data?.sandbox ? " (sandbox)" : ""}:{" "}
            <span className="font-medium tabular-nums text-foreground">{fleet.data ? naira(fleet.data.wallet_balance) : fleet.isError ? "unavailable" : "..."}</span>
          </p>
          {overFleet && fleet.data && (
            <Alert tone="error">
              The fleet wallet only has {naira(fleet.data.wallet_balance)}, so LotGrids would reject this grant. Fund it on the LotGrids Partner Dashboard first, or grant less.
            </Alert>
          )}
          <label className="text-sm font-medium">
            Notes
            <textarea value={notes} onChange={(event) => setNotes(event.target.value.slice(0, 500))} rows={3} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:border-brand focus:ring-3 focus:ring-brand/20" />
            <span className="mt-1 block text-xs text-muted">{notes.length}/500</span>
          </label>
          {driver && !driver.vehicle && <Alert tone="error">This driver has no assigned vehicle. The API will reject free grants until a vehicle is assigned.</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
        <ModalActions>
          <Button variant="secondary" onClick={() => { setAmbiguous(false); setError(null); onClose(); }} disabled={grantMutation.isPending}>Cancel</Button>
          <Button onClick={() => { setError(null); setConfirmOpen(true); }} disabled={invalid}>Review grant</Button>
        </ModalActions>
      </Modal>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm free grant"
        confirmLabel="Allocate grant"
        tone="primary"
        loading={grantMutation.isPending}
        error={error}
        onConfirm={() => {
          setError(null);
          grantMutation.mutate();
        }}
      >
        <p>
          Send {naira(numericAmount || 0)} from the LotGrids fleet wallet to {driver ? driverLabel(driver) : "this driver"}. This credits their EV wallet immediately and cannot be undone.
        </p>
      </ConfirmDialog>
    </>
  );
}

function AllocationDetail({ id, onClose, driver }: { id: string | null; onClose: () => void; driver?: DriverOption }) {
  const query = useQuery({
    queryKey: queryKeys.walletAllocations.detail(id ?? ""),
    queryFn: ({ signal }) => getWalletAllocation(id!, signal),
    enabled: Boolean(id),
    // While waiting on the driver, poll so the modal flips as soon as the payment lands or the window closes.
    refetchInterval: (q) => (q.state.data?.status === "PENDING_PAYMENT" ? 15_000 : false),
  });
  const allocation = query.data;

  return (
    <Modal open={Boolean(id)} onClose={onClose} title="Allocation details" size="lg">
      {query.isLoading ? (
        <SkeletonRows rows={5} columns={2} />
      ) : query.isError || !allocation ? (
        <ErrorState message={errorMessage(query.error, "Allocation unavailable.")} onRetry={() => query.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted">{driver ? driverLabel(driver) : `Driver ${shortId(allocation.user_id)}`}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{naira(allocation.amount)}</p>
            </div>
            <Badge tone={statusTone(allocation.status)}>{labelStatus(allocation.status)}</Badge>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Detail label="Type" value={TYPE_LABELS[allocation.type]} />
            <Detail label="kWh equivalent" value={`${allocation.kwh_equivalent.toLocaleString()} kWh`} />
            <Detail label="Rate" value={naira(allocation.rate_per_kwh, 2)} />
            <Detail label="Created" value={formatDateTime(allocation.created_at)} />
            <Detail label="Paid" value={allocation.paid_at ? formatDateTime(allocation.paid_at) : "Not paid"} />
            {allocation.type === "PAID_TOPUP" && (
              <Detail
                label="LotGrids allocation"
                value={
                  allocation.status !== "COMPLETED"
                    ? allocation.status === "AWAITING_ALLOCATION" ? "Not allocated yet" : "Not allocated"
                    : allocation.confirmed_by
                      ? `Retried by an admin${allocation.confirmed_at ? ` · ${formatDateTime(allocation.confirmed_at)}` : ""}`
                      : "Automatic"
                }
              />
            )}
            <Detail label="Payment reference" value={allocation.payment_reference ?? "None"} />
            <Detail label="Checkout reference" value={allocation.checkout_transaction_reference ?? "None"} />
          </dl>
          {allocation.checkout_account_number && <PaymentDetails allocation={allocation} onExpire={() => query.refetch()} />}
          {allocation.notes && <Alert>{allocation.notes}</Alert>}
        </div>
      )}
    </Modal>
  );
}

function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** Live time left to pay a top-up, with a bar that drains across the checkout window and turns red near the end. */
function ExpiryCountdown({ createdAt, expiresAt, onExpire }: { createdAt: string; expiresAt: string; onExpire: () => void }) {
  const end = new Date(expiresAt).getTime();
  const start = new Date(createdAt).getTime();
  const now = useNow();
  const remaining = end - now;
  const done = remaining <= 0;
  const urgent = !done && remaining <= 5 * 60_000;
  const fraction = done ? 0 : Math.min(1, remaining / Math.max(end - start, 1));

  useEffect(() => {
    // Fire once when the window closes; the parent only refetches, which flips the status to EXPIRED.
    if (done) onExpire();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const tone = done || urgent ? "text-danger" : "text-brand";
  return (
    <div className="mt-3 rounded-lg bg-surface px-3 py-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-muted">{done ? "Payment window" : "Time left to pay"}</p>
          <p role="timer" className={`mt-1 text-3xl font-semibold tabular-nums ${tone}`}>
            {done ? "Expired" : formatCountdown(remaining)}
          </p>
        </div>
        <p className="pb-1 text-right text-xs text-muted">
          {done ? "Closed" : "Closes"} {formatDateTime(expiresAt)}
        </p>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-1000 ease-linear ${done || urgent ? "bg-danger" : "bg-brand"}`}
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
      {urgent && <p className="mt-2 text-xs text-danger">Less than 5 minutes left. The driver needs to pay now or request a new top-up.</p>}
    </div>
  );
}

/** The one-off account a driver pays a top-up into; only payable while the allocation is `PENDING_PAYMENT`. */
function PaymentDetails({ allocation, onExpire }: { allocation: WalletAllocation; onExpire: () => void }) {
  // The detail endpoint is uncached and applies expiry on read, so `EXPIRED` is reliable after a refetch.
  const expired = allocation.status === "EXPIRED";
  const awaitingPayment = allocation.status === "PENDING_PAYMENT";
  const payable = awaitingPayment && !expired;
  const accountNumber = allocation.checkout_account_number!;

  const rows: { label: string; value: string; copy?: string }[] = [
    { label: "Bank", value: allocation.checkout_bank_name ?? "-" },
    { label: "Account number", value: accountNumber, copy: accountNumber },
    { label: "Account name", value: allocation.checkout_account_name?.trim() || "-", copy: allocation.checkout_account_name?.trim() || undefined },
    { label: "Amount to pay", value: naira(allocation.amount), copy: String(allocation.amount) },
  ];

  return (
    <section className={`rounded-lg border p-4 ${payable ? "border-brand/40 bg-brand/5" : "border-border bg-subtle/60"}`}>
      <h3 className="text-sm font-semibold">Payment details</h3>
      <p className="mt-1 text-xs text-muted">
        {payable
          ? "Transfer the exact amount to this one-off account before the time runs out."
          : expired
            ? "This account can no longer accept payment."
            : "The account this top-up was paid into."}
      </p>
      {awaitingPayment && allocation.checkout_expires_at && (
        <ExpiryCountdown createdAt={allocation.created_at} expiresAt={allocation.checkout_expires_at} onExpire={onExpire} />
      )}
      {expired && allocation.checkout_expires_at && (
        <p className="mt-2 text-xs text-danger">Expired {formatDateTime(allocation.checkout_expires_at)}</p>
      )}
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
            <div className="min-w-0">
              <dt className="text-xs font-medium uppercase tracking-wider text-muted">{row.label}</dt>
              <dd className={`mt-1 break-words text-sm font-medium ${row.label === "Account number" ? "font-mono" : ""}`}>{row.value}</dd>
            </div>
            {row.copy && <CopyButton value={row.copy} label={`Copy ${row.label.toLowerCase()}`} />}
          </div>
        ))}
      </dl>
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-subtle px-3 py-2">
      <dt className="text-xs font-medium uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
    </div>
  );
}

function RetryAllocationDialog({ allocation, onClose, onChanged }: { allocation: WalletAllocation | null; onClose: () => void; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const fleet = useFleetBalance(Boolean(allocation));
  const mutation = useMutation({
    mutationFn: () => retryWalletAllocation(allocation!.id),
    onSuccess: (updated) => {
      toast.success("Allocation completed and wallet credited.");
      queryClient.setQueryData(queryKeys.walletAllocations.detail(updated.id), updated);
      onChanged();
      setError(null);
      onClose();
    },
    onError: (err) => {
      const message = errorMessage(err, "Could not retry this allocation.");
      // 409 means it was already handled (or is no longer awaiting); refetch to show its real state.
      if (err instanceof ApiError && err.status === 409) onChanged();
      setError(message);
    },
  });

  return (
    <ConfirmDialog
      open={Boolean(allocation)}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="Retry LotGrids allocation"
      confirmLabel="Retry allocation"
      tone="primary"
      loading={mutation.isPending}
      error={error}
      onConfirm={() => {
        setError(null);
        mutation.mutate();
      }}
    >
      <p>
        {allocation ? naira(allocation.amount) : "This amount"} was paid but could not be allocated to the driver on LotGrids. Make sure the fleet wallet on the LotGrids Partner Dashboard has enough balance{fleet.data ? ` (it has ${naira(fleet.data.wallet_balance)} now)` : ""}, then retry. The driver&apos;s wallet is credited as soon as it goes through.
      </p>
    </ConfirmDialog>
  );
}
