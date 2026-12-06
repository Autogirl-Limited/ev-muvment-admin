import { apiFetch } from "@/lib/api/browser";
import { toQuery } from "@/lib/api/configuration";
import type { GroupExternalEmail } from "@/lib/api/checklists-groups";
import type { ReportRecipient, ReportRunStatus, ReportTrigger } from "@/lib/api/daily-report";
import type { Pagination } from "@/lib/api/staff";

/**
 * Bolt cash vs DVA payments. The API keeps its own copy of Bolt's rides
 * (synced from the Bolt Fleet API) and compares each driver's cash rides with
 * what they paid into their DVA, per Lagos day.
 */

export type VarianceStatus = "BALANCED" | "SHORT" | "OVER" | "UNLINKED" | "NOT_ON_BOLT";
export type SyncTrigger = "SCHEDULED" | "REPORT" | "MANUAL" | "BACKFILL";
export type SyncStatus = "RUNNING" | "SUCCEEDED" | "FAILED";
export type MatchMethod = "NONE" | "EMAIL" | "LOTGRIDS_EMAIL" | "PHONE" | "MANUAL";

export interface SyncRun {
  id: string;
  trigger: SyncTrigger;
  status: SyncStatus;
  window_start: string;
  window_end: string;
  company_count: number;
  drivers_synced: number;
  rides_fetched: number;
  rides_created: number;
  rides_updated: number;
  error: string | null;
  triggered_by: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface SyncState {
  /** False until the Bolt API keys are set on the server. */
  configured: boolean;
  enabled: boolean;
  interval_minutes: number;
  last_run: SyncRun | null;
  last_success_at: string | null;
  /** Rides are complete up to this moment. */
  synced_through: string | null;
}

export interface VarianceDay {
  day: string;
  bolt_cash: number;
  cash_rides: number;
  finished_rides: number;
  bolt_earnings: number;
  dva_amount: number;
  dva_transfers: number;
  variance: number | null;
  status: VarianceStatus;
  /** Cash ride fares that day, before Bolt's own earnings replaced them. */
  fare_cash?: number;
  /** `bolt_cash` is the cash in Bolt's per-driver earnings (from the Bolt API). */
  cash_from_earnings?: boolean;
}

/** Where a driver's Bolt cash came from: ride fares, Bolt's per-driver earnings (API), or some days each. */
export type CashSource = "RIDES" | "BOLT_EARNINGS" | "MIXED";

export interface VarianceRow {
  /** The driver's user id, or `bolt:<uuid>` for a Bolt driver not linked yet. */
  key: string;
  user_id: string | null;
  bolt_driver_uuids: string[];
  name: string;
  username: string | null;
  phone: string | null;
  vehicle_plate_number: string | null;
  bolt_cash: number;
  cash_rides: number;
  finished_rides: number;
  bolt_earnings: number;
  dva_amount: number;
  dva_transfers: number;
  /** DVA minus Bolt cash: negative means they paid in less. Null when not compared. */
  variance: number | null;
  status: VarianceStatus;
  /** Cash ride fares over the period, before Bolt's own earnings replaced them. */
  fare_cash?: number;
  cash_source?: CashSource;
  days: VarianceDay[];
}

export interface VarianceTotals {
  bolt_cash: number;
  bolt_cash_unlinked: number;
  bolt_earnings: number;
  cash_rides: number;
  finished_rides: number;
  dva_amount: number;
  dva_not_on_bolt: number;
  compared_bolt_cash: number;
  compared_dva_amount: number;
  net_variance: number;
  shortfall: number;
  overage: number;
  balanced: number;
  short: number;
  over: number;
  unlinked: number;
  not_on_bolt: number;
}

export interface VarianceReport {
  date_from: string;
  date_to: string;
  tolerance: number;
  totals: VarianceTotals;
  rows: VarianceRow[];
  generated_at: string;
  stale_warning: string | null;
  sync: SyncState;
  /** Days whose Bolt cash comes from Bolt's per-driver earnings (read from the Bolt API). */
  earnings_days?: string[];
  /** Days not read from Bolt yet: their Bolt cash is ride fares, which can be higher. */
  missing_earnings_days?: string[];
}

export interface BoltRide {
  order_reference: string;
  driver_uuid: string | null;
  status: string;
  payment_method: string | null;
  category_name: string | null;
  currency: string | null;
  price_total: number | null;
  tip: number | null;
  distance_km: number | null;
  request_created_at: string | null;
  finished_at: string | null;
  ride_date: string;
}

export interface DriverProfile {
  user_id: string;
  name: string;
  username: string;
  phone: string | null;
  vehicle_plate_number: string | null;
}

export interface BoltDriver {
  uuid: string;
  company_id: number;
  name: string;
  email: string | null;
  phone: string | null;
  status: string | null;
  match_method: MatchMethod;
  /** An admin marked this Bolt driver as not one of ours. */
  ignored: boolean;
  linked_at: string | null;
  last_seen_at: string | null;
  user: DriverProfile | null;
}

export interface VarianceRun {
  id: string;
  report_date: string;
  trigger: ReportTrigger;
  status: ReportRunStatus;
  recipient_count: number;
  delivered_count: number;
  bolt_cash: number;
  dva_amount: number;
  shortfall: number;
  overage: number;
  drivers_short: number;
  error: string | null;
  triggered_by: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface VarianceEmailSettings {
  group_id: string;
  group_name: string;
  schedule: {
    enabled: boolean;
    send_hour: number;
    utc_offset_hours: number;
    next_send_at: string;
    latest_report_day: string;
  };
  recipients: ReportRecipient[];
  external_emails: GroupExternalEmail[];
  recent_runs: VarianceRun[];
  bolt_configured: boolean;
}

/** A Bolt fleet company the API key can reach, with what we hold for it. */
export interface BoltCompany {
  company_id: number;
  name: string;
  legal_name: string | null;
  city_name: string | null;
  country_code: string | null;
  /** "active" or "deactivated" as Bolt reports it. */
  status: string;
  drivers: number;
  linked_drivers: number;
  rides: number;
  first_ride_date: string | null;
  last_ride_date: string | null;
  last_seen_at: string | null;
}

const BASE = "/bolt-variance";

export function getVariance(range: { dateFrom: string; dateTo: string; company?: number }, signal?: AbortSignal) {
  return apiFetch<VarianceReport>(`${BASE}${toQuery(range)}`, { signal });
}

export function getBoltCompanies(signal?: AbortSignal) {
  return apiFetch<BoltCompany[]>(`${BASE}/companies`, { signal });
}

export function syncBoltCompanies() {
  return apiFetch<{ found: number; companies: BoltCompany[] }>(`${BASE}/companies/sync`, { method: "POST" });
}

export function getVarianceRuns(params: { page: number; page_size: number }, signal?: AbortSignal) {
  return apiFetch<{ items: VarianceRun[]; pagination: Pagination }>(`${BASE}/report/runs${toQuery(params)}`, { signal });
}

export function getDriverRides(params: { key: string; dateFrom: string; dateTo: string }, signal?: AbortSignal) {
  return apiFetch<BoltRide[]>(`${BASE}/rides${toQuery(params)}`, { signal });
}

function toBlob(file: { file_name: string; content_type: string; content_base64: string }) {
  const bytes = Uint8Array.from(atob(file.content_base64), (char) => char.charCodeAt(0));
  return { fileName: file.file_name, blob: new Blob([bytes], { type: file.content_type }) };
}

export async function exportVariance(params: { dateFrom: string; dateTo: string; format: "xlsx" | "csv"; company?: number }) {
  const file = await apiFetch<{ file_name: string; content_type: string; content_base64: string }>(
    `${BASE}/export${toQuery(params)}`,
  );
  return toBlob(file);
}

export function listBoltDrivers(signal?: AbortSignal) {
  return apiFetch<BoltDriver[]>(`${BASE}/drivers`, { signal });
}

export function searchLinkCandidates(search: string, signal?: AbortSignal) {
  return apiFetch<DriverProfile[]>(`${BASE}/drivers/candidates${toQuery({ search: search.trim() || undefined })}`, { signal });
}

export function updateBoltDriver(uuid: string, input: { action: "LINK"; user_id: string } | { action: "IGNORE" | "AUTO" }) {
  return apiFetch<BoltDriver>(`${BASE}/drivers/${encodeURIComponent(uuid)}`, { method: "PATCH", body: input });
}

export function startSync(days?: number) {
  return apiFetch<SyncState>(`${BASE}/sync`, { method: "POST", body: days ? { days } : {} });
}

export function listSyncRuns(signal?: AbortSignal) {
  return apiFetch<SyncRun[]>(`${BASE}/sync-runs${toQuery({ limit: 10 })}`, { signal });
}

export function getVarianceEmailSettings(signal?: AbortSignal) {
  return apiFetch<VarianceEmailSettings>(`${BASE}/report`, { signal });
}

export function sendVarianceEmail(input: { target: "ME" | "GROUP"; date: string }) {
  return apiFetch<VarianceRun>(`${BASE}/report/send`, { method: "POST", body: input });
}
