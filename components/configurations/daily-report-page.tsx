"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon } from "@/components/dashboard/screen-kit";
import { reachCount, ReportRecipientsCard } from "@/components/configurations/report-recipients";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { downloadConfirm, useConfirm } from "@/components/ui/use-confirm";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import {
  downloadDailyReport,
  getDailyReport,
  getDailyReportRuns,
  sendDailyReport,
  type DailyReportOverview,
  type ReportRun,
  type ReportRunStatus,
  type ReportTrigger,
} from "@/lib/api/daily-report";
import { downloadBlob } from "@/lib/export/spreadsheet";
import { formatDateTime, formatRelative, LAGOS, naira } from "@/lib/format";
import { CACHE } from "@/lib/query/cache";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

// ---------------------------------------------------------------- formatting

const dayFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longDayFormat = new Intl.DateTimeFormat("en-NG", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: LAGOS });
const whenDayFormat = new Intl.DateTimeFormat("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: LAGOS });
const whenLabel = (iso: string) => `${whenDayFormat.format(new Date(iso))}, ${timeFormat.format(new Date(iso))}`;

function dayLabel(day: string, long = false) {
  return (long ? longDayFormat : dayFormat).format(new Date(`${day}T00:00:00Z`));
}

function addDays(day: string, days: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days, 12)).toISOString().slice(0, 10);
}

function hourLabel(hour: number) {
  return timeFormat.format(new Date(Date.UTC(2026, 0, 1, hour - 1))); // Lagos is UTC+1
}

/** "in 14 h", "in 35 min" */
function untilLabel(iso: string) {
  const minutes = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest && hours < 6 ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

/** The day a run covers, from its window start in Lagos time. */
function runDay(run: ReportRun) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LAGOS }).format(new Date(run.period_start));
}

const STATUS: Record<ReportRunStatus, { label: string; tone: "success" | "danger" | "neutral" | "brand" }> = {
  SENT: { label: "Delivered", tone: "success" },
  PARTIAL: { label: "Partly delivered", tone: "danger" },
  FAILED: { label: "Failed", tone: "danger" },
  SKIPPED: { label: "Not sent", tone: "neutral" },
  SENDING: { label: "Sending", tone: "brand" },
};

const TRIGGER: Record<ReportTrigger, string> = {
  SCHEDULED: "Scheduled",
  MANUAL: "Resent to everyone",
  PREVIEW: "Preview",
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

// ---------------------------------------------------------------- schedule

function ScheduleCard({ overview }: { overview: DailyReportOverview }) {
  const { schedule } = overview;
  const lastScheduled = overview.recent_runs.find((run) => run.trigger === "SCHEDULED");
  const reaching = reachCount(overview.recipients, overview.external_emails ?? []);

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
      <span aria-hidden className="pointer-events-none absolute -right-20 -top-20 size-56 rounded-full bg-brand-soft opacity-70 blur-2xl" />
      <div className="relative grid gap-5 md:grid-cols-[1.3fr_1fr_1fr] md:gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Next email</p>
          {schedule.enabled ? (
            <>
              <p className="mt-1 text-2xl font-semibold tracking-tight">{whenLabel(schedule.next_send_at)}</p>
              <p className="mt-1 text-sm text-muted">
                {untilLabel(schedule.next_send_at)} · to {reaching} {reaching === 1 ? "person" : "people"}
              </p>
            </>
          ) : (
            <p className="mt-1 text-lg font-semibold text-danger">Paused on the server</p>
          )}
        </div>
        <div className="min-w-0 md:border-l md:border-border md:pl-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Every day</p>
          <p className="mt-1 text-base font-semibold">{hourLabel(schedule.send_hour)}, Lagos time</p>
          <p className="mt-1 text-sm text-muted">Covers the 24 hours up to {hourLabel(schedule.send_hour)}</p>
        </div>
        <div className="min-w-0 md:border-l md:border-border md:pl-6">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Last scheduled send</p>
          {lastScheduled ? (
            <>
              <div className="mt-1.5">
                <Badge tone={STATUS[lastScheduled.status].tone} dot>
                  {STATUS[lastScheduled.status].label}
                </Badge>
              </div>
              <p className="mt-1.5 text-sm text-muted" title={formatDateTime(lastScheduled.started_at)}>
                {formatRelative(lastScheduled.started_at)} · {naira(lastScheduled.total_amount)}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted">None yet. The first goes out at the next send time.</p>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- send / download

function SendCard({ overview, onSent }: { overview: DailyReportOverview; onSent: () => void }) {
  const user = useCurrentUser();
  const toast = useToast();
  const latest = overview.schedule.latest_report_day;
  const days = Array.from({ length: 14 }, (_, index) => addDays(latest, -index));
  const [day, setDay] = useState(latest);
  const [confirmGroup, setConfirmGroup] = useState(false);
  const reaching = reachCount(overview.recipients, overview.external_emails ?? []);

  const send = useMutation({
    mutationFn: (target: "ME" | "GROUP") => sendDailyReport({ target, date: day }),
    onSuccess: (run, target) => {
      setConfirmGroup(false);
      onSent();
      if (run.status === "SENT") {
        toast.success(target === "ME" ? `Preview sent to ${user.email}.` : `Report sent to ${run.delivered_count} ${run.delivered_count === 1 ? "person" : "people"}.`);
      } else if (run.status === "SKIPPED") {
        toast.error(run.error ?? "Nobody could receive it.");
      } else {
        toast.error(`Sent to ${run.delivered_count} of ${run.recipient_count}. ${run.error ?? ""}`.trim());
      }
    },
    onError: (error) => {
      setConfirmGroup(false);
      toast.error(errorMessage(error, "The report couldn't be sent. Please try again."));
    },
  });

  const { confirm, dialog } = useConfirm();
  const download = useMutation({
    mutationFn: () => downloadDailyReport(day),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
  });

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <h2 className="text-base font-semibold">Send or download</h2>
      <p className="mt-0.5 text-sm text-muted">Check a day&apos;s report before it goes out, or send it again if someone missed it.</p>

      <div className="mt-4">
        <Select label="Report for" value={day} onChange={(event) => setDay(event.target.value)}>
          {days.map((option, index) => (
            <option key={option} value={option}>
              {dayLabel(option, true)}
              {index === 0 ? " (latest)" : ""}
            </option>
          ))}
        </Select>
        <p className="mt-1.5 text-xs text-muted">
          {hourLabel(overview.schedule.send_hour)} {dayLabel(day)} to {hourLabel(overview.schedule.send_hour)} {dayLabel(addDays(day, 1))}
        </p>
      </div>

      <div className="mt-4 grid gap-2">
        <Button variant="secondary" fullWidth loading={download.isPending} onClick={() => confirm(downloadConfirm({ format: "xlsx", what: <>the DVA payments report for <strong className="text-foreground">{dayLabel(day)}</strong></>, action: () => download.mutateAsync() }))}>
          <Icon name="download" className="size-4" />
          Download Excel
        </Button>
        <Button
          variant="secondary"
          fullWidth
          loading={send.isPending && send.variables === "ME"}
          disabled={send.isPending || !user.email}
          onClick={() =>
            confirm({
              title: "Email yourself a preview?",
              confirmLabel: "Yes, send preview",
              tone: "primary",
              body: (
                <p>
                  We&apos;ll email the daily payment report for <strong className="text-foreground">{dayLabel(day)}</strong> to{" "}
                  <strong className="text-foreground">{user.email}</strong> only. Nobody else gets it.
                </p>
              ),
            }).then((ok) => ok && send.mutate("ME"))
          }
          title={user.email ? undefined : "Your account has no email address"}
        >
          <Icon name="mail" className="size-4" />
          Email me a preview
        </Button>
        <Button
          fullWidth
          loading={send.isPending && send.variables === "GROUP"}
          disabled={send.isPending || reaching === 0}
          onClick={() => setConfirmGroup(true)}
        >
          <Icon name="users" className="size-4" />
          Send to everyone ({reaching})
        </Button>
      </div>

      {dialog}
      <ConfirmDialog
        open={confirmGroup}
        onClose={() => setConfirmGroup(false)}
        onConfirm={() => send.mutate("GROUP")}
        title="Send this report to everyone?"
        confirmLabel={`Send to ${reaching}`}
        tone="primary"
        loading={send.isPending}
      >
        <p>
          The report for <strong className="font-semibold text-foreground">{dayLabel(day, true)}</strong> will be emailed to all {reaching}{" "}
          {reaching === 1 ? "recipient" : "recipients"}, even if they already got it.
        </p>
      </ConfirmDialog>
    </section>
  );
}

// ---------------------------------------------------------------- history

const HISTORY_PAGE_SIZE = 8;

/** Send history, a page at a time, so it stays quick however long it gets. */
function HistoryCard() {
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: queryKeys.dailyReportRuns(page),
    queryFn: ({ signal }) => getDailyReportRuns({ page, page_size: HISTORY_PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    ...CACHE.live,
  });
  const runs = history.data?.items ?? [];
  const pagination = history.data?.pagination;
  const total = pagination?.total_items ?? 0;

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Recent sends</h2>
          <p className="text-xs text-muted">Scheduled emails, previews and resends</p>
        </div>
        {total > 0 && <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-xs tabular-nums text-muted">{total} total</span>}
      </header>
      {history.isPending ? (
        <div role="status" aria-label="Loading" className="animate-pulse divide-y divide-border">
          {[0, 1, 2].map((row) => <div key={row} className="h-20 bg-subtle/40" />)}
        </div>
      ) : history.isError && !history.data ? (
        <ErrorState message={errorMessage(history.error, "The send history couldn't be loaded.")} onRetry={() => history.refetch()} />
      ) : runs.length === 0 ? (
        <EmptyState icon="clock" title="Nothing sent yet">
          Sends show up here, including any that failed.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {runs.map((run) => {
            const status = STATUS[run.status];
            return (
              <li key={run.id} className="px-4 py-3.5 sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{dayLabel(runDay(run), true)}</p>
                    <p className="text-xs text-muted" title={formatDateTime(run.started_at)}>
                      {TRIGGER[run.trigger]} · {formatRelative(run.started_at)}
                    </p>
                  </div>
                  <Badge tone={status.tone} dot>
                    {status.label}
                  </Badge>
                </div>
                <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                  <div className="flex gap-1">
                    <dt className="text-muted">Received</dt>
                    <dd className="font-medium tabular-nums">{naira(run.total_amount)}</dd>
                  </div>
                  <div className="flex gap-1">
                    <dt className="text-muted">Payments</dt>
                    <dd className="font-medium tabular-nums">{run.transaction_count}</dd>
                  </div>
                  <div className="flex gap-1">
                    <dt className="text-muted">Delivered</dt>
                    <dd className="font-medium tabular-nums">
                      {run.delivered_count} of {run.recipient_count}
                    </dd>
                  </div>
                </dl>
                {run.error && <p className="mt-1.5 text-xs text-danger [overflow-wrap:anywhere]">{run.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {total > HISTORY_PAGE_SIZE && <Pagination pagination={pagination} onPage={setPage} noun="sends" />}
    </section>
  );
}

// ---------------------------------------------------------------- page

export function DailyReportPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: queryKeys.dailyReport,
    queryFn: ({ signal }) => getDailyReport(signal),
    enabled: isStaff,
    refetchOnWindowFocus: true,
    ...CACHE.settings,
  });
  const overview = query.data;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.dailyReport });
    queryClient.invalidateQueries({ queryKey: queryKeys.groups.all });
  };

  if (!isStaff) return <AccessDenied />;

  const header = (
    <ConfigPageHeader
      icon="mail"
      title="Daily payment report"
      description="Every morning at 2:00 AM, everyone below is emailed an Excel and CSV of every DVA payment from the EV fleet in the previous 24 hours."
    />
  );

  if (query.isPending) {
    return (
      <div>
        {header}
        <div role="status" aria-label="Loading" className="animate-pulse space-y-5">
          <div className="h-32 rounded-2xl bg-subtle" />
          <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
            <div className="h-80 rounded-2xl bg-subtle" />
            <div className="h-80 rounded-2xl bg-subtle" />
          </div>
        </div>
      </div>
    );
  }

  if (query.isError || !overview) {
    if (query.error instanceof ApiError && query.error.status === 403) return <AccessDenied />;
    return (
      <div>
        {header}
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={errorMessage(query.error, "Something went wrong.")} onRetry={() => query.refetch()} />
        </div>
      </div>
    );
  }

  const externalEmails = overview.external_emails ?? [];
  const reaching = reachCount(overview.recipients, externalEmails);

  return (
    <div>
      {header}

      <div className="space-y-5">
        <ScheduleCard overview={overview} />

        {overview.recipients.length + externalEmails.length > 0 && reaching === 0 && (
          <Alert tone="error">
            Nobody listed can receive the email right now, so the next send will be skipped. Add a staff member or an email address.
          </Alert>
        )}

        {/* Phones: recipients, send, history. Desktop: send sits in a sticky right column. */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] [&>*]:min-w-0">
          <div className="lg:col-start-1 lg:row-start-1">
            <ReportRecipientsCard
              groupId={overview.group_id}
              groupName={overview.group_name}
              reportName="daily payment report"
              recipients={overview.recipients}
              externalEmails={externalEmails}
              isAdmin={isAdmin}
              onChanged={refresh}
            />
          </div>
          <div className="space-y-5 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <SendCard overview={overview} onSent={refresh} />
            <p className="flex items-start gap-2 px-1 text-xs text-muted">
              <Icon name="info" className="mt-px size-3.5 shrink-0" />
              <span>
                Recipients are the{" "}
                <Link href={`/configurations/groups/${overview.group_id}`} className="font-medium text-brand underline-offset-2 hover:underline">
                  DVA Daily Report group
                </Link>
                . Each person gets their own email, so nobody sees who else receives it.
              </span>
            </p>
          </div>
          <div className="lg:col-start-1 lg:row-start-2">
            <HistoryCard />
          </div>
        </div>
      </div>
    </div>
  );
}
