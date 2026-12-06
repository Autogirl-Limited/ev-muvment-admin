import { apiFetch } from "@/lib/api/browser";
import type { Pagination } from "@/lib/api/staff";
import { toQuery } from "@/lib/api/configuration";
import type { GroupExternalEmail, GroupMember } from "@/lib/api/checklists-groups";

export type ReportTrigger = "SCHEDULED" | "MANUAL" | "PREVIEW";
export type ReportRunStatus = "SENDING" | "SENT" | "PARTIAL" | "FAILED" | "SKIPPED";

export interface ReportRecipient extends Omit<GroupMember, "phone_number"> {
  /** False when the email can't reach them; `reason` says why. */
  receives: boolean;
  reason: string | null;
}

export interface ReportRun {
  id: string;
  period_start: string;
  period_end: string;
  trigger: ReportTrigger;
  status: ReportRunStatus;
  recipient_count: number;
  delivered_count: number;
  transaction_count: number;
  total_amount: number;
  error: string | null;
  triggered_by: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface DailyReportOverview {
  group_id: string;
  group_name: string;
  schedule: {
    enabled: boolean;
    send_hour: number;
    utc_offset_hours: number;
    next_send_at: string;
    /** YYYY-MM-DD of the most recent day whose report is ready. */
    latest_report_day: string;
  };
  recipients: ReportRecipient[];
  /** Outside addresses that also get the email. */
  external_emails: GroupExternalEmail[];
  recent_runs: ReportRun[];
}

const BASE = "/dva-transactions/daily-report";

export function getDailyReport(signal?: AbortSignal) {
  return apiFetch<DailyReportOverview>(BASE, { signal });
}

export function getDailyReportRuns(params: { page: number; page_size: number }, signal?: AbortSignal) {
  return apiFetch<{ items: ReportRun[]; pagination: Pagination }>(`${BASE}/runs${toQuery(params)}`, { signal });
}

export function sendDailyReport(input: { target: "ME" | "GROUP"; date: string }) {
  return apiFetch<ReportRun>(`${BASE}/send`, { method: "POST", body: input });
}

export async function downloadDailyReport(date: string) {
  const file = await apiFetch<{ file_name: string; content_type: string; content_base64: string }>(
    `${BASE}/download${toQuery({ date })}`,
  );
  const bytes = Uint8Array.from(atob(file.content_base64), (char) => char.charCodeAt(0));
  return { fileName: file.file_name, blob: new Blob([bytes], { type: file.content_type }) };
}
