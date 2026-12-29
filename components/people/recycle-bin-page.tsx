"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput, SkeletonRows } from "@/components/dashboard/screen-kit";
import { Avatar } from "@/components/people/people-parts";
import { EraseDriverDialog, RestoreDriverDialog, recordsText } from "@/components/people/recycle-bin-dialogs";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import type { DeletedDriver } from "@/lib/api/users";
import { formatDateTime, formatRelative, fullName } from "@/lib/format";
import { useSearchState, useUrlState } from "@/lib/hooks/use-url-state";
import { useCurrentUser } from "@/lib/query/user";
import { useRecycleBin } from "@/lib/query/users";

const ROW_GRID = "lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto]";

export function RecycleBinPage() {
  const isAdmin = useCurrentUser().user_type === "ADMIN";
  const url = useUrlState();
  const search = useSearchState(url, "q");
  const term = search.committed.trim();
  const bin = useRecycleBin({ page: url.page, searchTerm: term || undefined }, isAdmin);
  const [dialog, setDialog] = useState<{ kind: "restore" | "erase"; driver: DeletedDriver } | null>(null);
  const close = () => setDialog(null);

  // Restoring or deleting the last driver on the last page leaves it empty.
  const lastPage = Math.max(1, bin.data?.pagination.total_pages ?? 1);
  const settled = Boolean(bin.data) && !bin.isPlaceholderData;
  useEffect(() => {
    if (settled && url.page > lastPage) url.set({ page: lastPage });
  }, [lastPage, settled, url]);

  if (!isAdmin) return <AccessDenied />;

  const drivers = bin.data?.items ?? [];

  return (
    <div className="space-y-5">
      <ConfigPageHeader
        icon="trash"
        backHref="/drivers"
        backLabel="Drivers"
        title="Recycle bin"
        description="Deleted drivers stay here until you restore them or delete them permanently. Their records are always kept."
      />

      <section className="rounded-2xl border border-border bg-surface p-4 shadow-card">
        <SearchInput value={search.text} onChange={search.setText} placeholder="Search name, username, phone or email" label="Search deleted drivers" />
      </section>

      <section aria-label="Deleted drivers" className={`overflow-hidden rounded-2xl border border-border bg-surface shadow-card transition-opacity ${bin.isPlaceholderData ? "opacity-60" : ""}`}>
        {bin.isLoading ? (
          <SkeletonRows rows={5} columns={4} />
        ) : bin.isError ? (
          <ErrorState message={bin.error.message} onRetry={() => bin.refetch()} />
        ) : drivers.length === 0 ? (
          <EmptyState icon="trash" title={term ? "No deleted drivers match" : "The recycle bin is empty"} action={term ? <Button variant="secondary" onClick={() => search.setText("")}>Clear search</Button> : undefined}>
            {term ? "Try another name, username, phone or email." : "When you delete a driver, they appear here so you can restore them."}
          </EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {drivers.map((driver) => (
                <li key={driver.id} className={`grid items-center gap-x-6 gap-y-3 px-4 py-4 sm:px-6 ${ROW_GRID}`}>
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar person={driver} />
                    <div className="min-w-0">
                      <Link href={`/drivers/${driver.id}`} className="block truncate rounded-sm text-sm font-medium transition hover:text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand">{fullName(driver)}</Link>
                      <p className="truncate text-xs text-muted">@{driver.username}{driver.phone_number ? ` · ${driver.phone_number}` : ""}</p>
                    </div>
                  </div>
                  <div className="min-w-0 text-sm">
                    <p title={formatDateTime(driver.deleted_at)}>Deleted {formatRelative(driver.deleted_at).replace("Just", "just")}</p>
                    {driver.deleted_by_name && <p className="truncate text-xs text-muted">by {driver.deleted_by_name}</p>}
                  </div>
                  <div className="min-w-0 text-sm">
                    <p className="truncate">{driver.vehicle ? `Drove ${driver.vehicle.name}` : "Had no vehicle"}</p>
                    <p className="text-xs text-muted">{recordsText(driver.records).slice(0, 2).join(" · ")}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:flex lg:justify-end">
                    <Button variant="secondary" onClick={() => setDialog({ kind: "restore", driver })} aria-label={`Restore ${fullName(driver)}`}>
                      <Icon name="refresh" className="size-4" />Restore
                    </Button>
                    <Button variant="secondary" className="text-danger! hover:bg-danger-soft!" onClick={() => setDialog({ kind: "erase", driver })} aria-label={`Permanently delete ${fullName(driver)}`}>
                      <Icon name="trash" className="size-4" /><span>Delete<span className="hidden sm:inline"> permanently</span></span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination pagination={bin.data?.pagination} onPage={(page) => url.set({ page })} noun="deleted drivers" />
          </>
        )}
      </section>

      <RestoreDriverDialog driver={dialog?.kind === "restore" ? dialog.driver : null} onClose={close} />
      <EraseDriverDialog driver={dialog?.kind === "erase" ? dialog.driver : null} onClose={close} />
    </div>
  );
}
