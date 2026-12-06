"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, IconButton } from "@/components/dashboard/screen-kit";
import { AddMembersDialog } from "@/components/configurations/group-detail-page";
import { Avatar } from "@/components/people/people-parts";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import { removeGroupMember } from "@/lib/api/checklists-groups";
import {
  downloadDailyReport,
  getDailyReport,
  sendDailyReport,
  type DailyReportOverview,
  type ReportRecipient,
  type ReportRun,
  type ReportRunStatus,
  type ReportTrigger,
} from "@/lib/api/daily-report";
import { downloadBlob } from "@/lib/export/spreadsheet";
import { formatDateTime, formatRelative, fullName, LAGOS, naira } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/navigation";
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
  const reaching = overview.recipients.filter((recipient) => recipient.receives).length;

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

// ---------------------------------------------------------------- recipients

function RecipientRow({ recipient, onRemove }: { recipient: ReportRecipient; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
      <Avatar person={recipient} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium">{fullName(recipient)}</span>
          <Badge tone={recipient.user_type === "ADMIN" ? "brand" : "neutral"}>{ROLE_LABELS[recipient.user_type]}</Badge>
        </p>
        {recipient.receives ? (
          <p className="truncate text-xs text-muted">{recipient.email}</p>
        ) : (
          <p className="flex items-center gap-1 text-xs font-medium text-danger">
            <Icon name="alertTriangle" className="size-3.5 shrink-0" />
            <span className="min-w-0">{recipient.reason ?? "Won't receive it"}</span>
          </p>
        )}
      </div>
      <IconButton label={`Stop sending to ${fullName(recipient)}`} icon="userMinus" tone="danger" onClick={onRemove} />
    </li>
  );
}

function RecipientsCard({
  overview,
  onAdd,
  onRemove,
}: {
  overview: DailyReportOverview;
  onAdd: () => void;
  onRemove: (recipient: ReportRecipient) => void;
}) {
  const recipients = overview.recipients;
  const reaching = recipients.filter((recipient) => recipient.receives).length;
  const blocked = recipients.length - reaching;

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">
            Recipients <span className="font-normal tabular-nums text-muted">({recipients.length})</span>
          </h2>
          <p className="text-xs text-muted">
            {reaching} will get the email
            {blocked > 0 && <span className="text-danger"> · {blocked} can&apos;t receive it</span>}
          </p>
        </div>
        <Button onClick={onAdd}>
          <Icon name="userPlus" className="size-4" />
          Add people
        </Button>
      </header>

      {recipients.length === 0 ? (
        <EmptyState
          icon="mail"
          title="Nobody gets this report yet"
          action={
            <Button onClick={onAdd}>
              <Icon name="userPlus" className="size-4" />
              Add the first person
            </Button>
          }
        >
          Add staff who should get the daily spreadsheet. Until then, the 2 AM run is skipped.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {recipients.map((recipient) => (
            <RecipientRow key={recipient.id} recipient={recipient} onRemove={() => onRemove(recipient)} />
          ))}
        </ul>
      )}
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
  const reaching = overview.recipients.filter((recipient) => recipient.receives).length;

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

  const download = useMutation({
    mutationFn: () => downloadDailyReport(day),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
    onError: (error) => toast.error(errorMessage(error, "The file couldn't be downloaded. Please try again.")),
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
        <Button variant="secondary" fullWidth loading={download.isPending} onClick={() => download.mutate()}>
          <Icon name="download" className="size-4" />
          Download Excel
        </Button>
        <Button
          variant="secondary"
          fullWidth
          loading={send.isPending && send.variables === "ME"}
          disabled={send.isPending || !user.email}
          onClick={() => send.mutate("ME")}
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

function HistoryCard({ runs }: { runs: ReportRun[] }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <header className="border-b border-border px-4 py-3.5 sm:px-5">
        <h2 className="text-base font-semibold">Recent sends</h2>
        <p className="text-xs text-muted">Scheduled emails, previews and resends</p>
      </header>
      {runs.length === 0 ? (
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
    </section>
  );
}

// ---------------------------------------------------------------- page

export function DailyReportPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const queryClient = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ReportRecipient | null>(null);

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

  const remove = useMutation({
    mutationFn: (recipient: ReportRecipient) => removeGroupMember(overview!.group_id, recipient.id),
    onSuccess: (_, recipient) => {
      queryClient.setQueryData<DailyReportOverview>(queryKeys.dailyReport, (current) =>
        current ? { ...current, recipients: current.recipients.filter((item) => item.id !== recipient.id) } : current,
      );
      refresh();
      setRemoving(null);
      toast.success(`${fullName(recipient)} won't get the report any more.`);
    },
  });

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

  const reaching = overview.recipients.filter((recipient) => recipient.receives).length;
  const group = {
    id: overview.group_id,
    name: overview.group_name,
    members: overview.recipients.map((recipient) => ({ ...recipient, phone_number: null })),
  };

  return (
    <div>
      {header}

      <div className="space-y-5">
        <ScheduleCard overview={overview} />

        {overview.recipients.length > 0 && reaching === 0 && (
          <Alert tone="error">
            Nobody listed can receive the email right now, so the next send will be skipped. Add a staff member with an email address.
          </Alert>
        )}

        {/* Phones: recipients, send, history. Desktop: send sits in a sticky right column. */}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
          <div className="lg:col-start-1 lg:row-start-1">
            <RecipientsCard
              overview={overview}
              onAdd={() => setAdding(true)}
              onRemove={(recipient) => {
                remove.reset();
                setRemoving(recipient);
              }}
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
            <HistoryCard runs={overview.recent_runs} />
          </div>
        </div>
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add people to the daily report" size="lg">
        {adding && <AddMembersDialog group={group} isAdmin={isAdmin} onClose={() => setAdding(false)} onAdded={refresh} />}
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
        title="Stop sending the report?"
        confirmLabel="Remove"
        loading={remove.isPending}
        error={remove.error ? errorMessage(remove.error, "Couldn't remove this person.") : null}
      >
        <p>
          <strong className="font-semibold text-foreground">{removing ? fullName(removing) : ""}</strong> will stop getting the daily payment report.
          You can add them back at any time.
        </p>
      </ConfirmDialog>
    </div>
  );
}
