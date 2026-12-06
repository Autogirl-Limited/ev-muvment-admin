"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { EmptyState, ErrorState, Icon } from "@/components/dashboard/screen-kit";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import { getBoltCompanies, syncBoltCompanies, type BoltCompany } from "@/lib/api/bolt-variance";
import { formatRelative } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";

const count = new Intl.NumberFormat("en-NG");

/** The `company` URL param as a Bolt company id, or undefined for every company. */
export function companyFromParam(value: string | null | undefined): number | undefined {
  return value && /^\d{1,18}$/.test(value) ? Number(value) : undefined;
}

export function useBoltCompanies(enabled = true) {
  return useQuery({
    queryKey: queryKeys.boltVariance.companies,
    queryFn: ({ signal }) => getBoltCompanies(signal),
    enabled,
    ...CACHE.list,
  });
}

export function companyLabel(company: BoltCompany) {
  return company.city_name && !company.name.toLowerCase().includes(company.city_name.toLowerCase())
    ? `${company.name} · ${company.city_name}`
    : company.name;
}

/**
 * "All companies" (the default) or one Bolt company. Hidden when there's only
 * one company, since there's nothing to choose between.
 */
export function CompanyPicker({
  value,
  onChange,
  className = "",
  alwaysShow = false,
}: {
  value: number | undefined;
  onChange: (company: number | undefined) => void;
  className?: string;
  alwaysShow?: boolean;
}) {
  const companies = useBoltCompanies();
  const list = companies.data ?? [];
  if (!alwaysShow && list.length < 2 && value === undefined) return null;

  return (
    <div className={className}>
      <Select
        label="Company"
        hideLabel
        value={value === undefined ? "ALL" : String(value)}
        onChange={(event) => onChange(event.target.value === "ALL" ? undefined : Number(event.target.value))}
        placeholder={companies.isPending ? "Loading companies…" : "All companies"}
      >
        <option value="ALL">All companies</option>
        {list.map((company) => (
          <option key={company.company_id} value={String(company.company_id)}>
            {companyLabel(company)}
            {company.status === "deactivated" ? " (inactive)" : ""}
          </option>
        ))}
      </Select>
    </div>
  );
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

/** Button + confirmation that asks Bolt for its current list of companies. */
export function SyncCompaniesButton({ variant = "secondary", label = "Check for new companies" }: { variant?: "secondary" | "primary"; label?: string }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const sync = useMutation({
    mutationFn: syncBoltCompanies,
    onSuccess: ({ found }) => {
      setOpen(false);
      toast.success(found === 1 ? "Company list is up to date: 1 company on Bolt." : `Company list is up to date: ${found} companies on Bolt.`);
      queryClient.invalidateQueries({ queryKey: queryKeys.boltVariance.companies });
    },
  });

  return (
    <>
      <Button variant={variant} onClick={() => { sync.reset(); setOpen(true); }} className="shrink-0">
        <Icon name="refresh" className="size-4" />
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => sync.mutate()}
        title="Check Bolt for new companies?"
        confirmLabel="Yes, check now"
        tone="primary"
        loading={sync.isPending}
        error={sync.error ? errorMessage(sync.error, "We couldn't reach Bolt just now. Please try again in a minute.") : null}
      >
        <p>We&apos;ll ask Bolt for the list of companies on our fleet account and add any new ones here.</p>
        <p>This only reads the company names. Rides and payments are not changed, and it usually takes a few seconds.</p>
      </ConfirmDialog>
    </>
  );
}

/** Every Bolt company we know, with how many drivers and rides we hold for it. */
export function CompaniesPanel({ isAdmin }: { isAdmin: boolean }) {
  const companies = useBoltCompanies();
  const list = companies.data ?? [];

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-semibold">Bolt companies</h2>
          <p className="text-sm text-muted">
            The companies on our Bolt fleet account. Every page shows all of them by default; pick one from the company filter to see only its drivers and rides.
          </p>
        </div>
        {isAdmin && <SyncCompaniesButton />}
      </div>

      {companies.isPending ? (
        <div role="status" aria-label="Loading" className="animate-pulse divide-y divide-border">
          {[0, 1, 2].map((row) => <div key={row} className="h-16 bg-subtle/40" />)}
        </div>
      ) : companies.isError ? (
        <ErrorState message={errorMessage(companies.error, "The companies couldn't be loaded.")} onRetry={() => companies.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon="globe" title="No companies yet" action={isAdmin ? <SyncCompaniesButton variant="primary" label="Check Bolt now" /> : undefined}>
          Companies appear here after the first sync with Bolt.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((company) => {
            const active = company.status !== "deactivated";
            return (
              <li key={company.company_id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                    <Icon name="globe" className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="[overflow-wrap:anywhere]">{company.name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${active ? "bg-success-soft text-success" : "bg-subtle text-muted"}`}>
                        {active ? "Active" : "Inactive"}
                      </span>
                    </p>
                    <p className="text-xs text-muted">
                      {[company.city_name, company.country_code?.toUpperCase(), `ID ${company.company_id}`].filter(Boolean).join(" · ")}
                      {company.last_seen_at && <> · checked {formatRelative(company.last_seen_at)}</>}
                    </p>
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-4 text-sm sm:flex sm:gap-6 sm:text-right">
                  <div>
                    <dt className="text-xs text-muted">Drivers</dt>
                    <dd className="font-semibold tabular-nums">{count.format(company.drivers)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Linked</dt>
                    <dd className="font-semibold tabular-nums">{count.format(company.linked_drivers)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Rides stored</dt>
                    <dd className="font-semibold tabular-nums">{count.format(company.rides)}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
