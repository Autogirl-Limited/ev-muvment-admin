import { apiFetch } from "@/lib/api/browser";
import { toQuery } from "@/lib/api/configuration";
import type { Paginated } from "@/lib/api/staff";

/**
 * Payment holds. After the 05:00 Bolt vs DVA variance report, every driver who
 * paid into their DVA less than the cash they collected on Bolt can't start
 * their pick-up checklist (so can't start a shift) until an admin authorises
 * them - or they pay the balance into their DVA, which unlocks them
 * automatically. Every staff role can view; only admins can authorise or re-check.
 */

export interface HoldDay {
  hold_id: string;
  variance_date: string;
  bolt_cash: number;
  dva_amount: number;
  shortfall: number;
  cash_rides: number;
}

export interface DriverHold {
  driver_id: string;
  driver_name: string;
  phone: string | null;
  vehicle_name: string | null;
  vehicle_plate_number: string | null;
  /** Naira owed across every short day still on hold. */
  owed: number;
  /** Naira paid into the DVA since the last short day ended. */
  paid_since: number;
  remaining: number;
  /** Paid in full - ready to authorise. */
  covered: boolean;
  held_since: string;
  days: HoldDay[];
}

export interface ActiveHolds {
  enabled: boolean;
  drivers: DriverHold[];
  total_drivers: number;
  covered_drivers: number;
  total_owed: number;
  total_remaining: number;
  latest_day: string;
}

export interface HoldHistoryItem {
  id: string;
  driver_id: string;
  driver_name: string;
  phone: string | null;
  vehicle_plate_number: string | null;
  variance_date: string;
  bolt_cash: number;
  dva_amount: number;
  shortfall: number;
  status: "ACTIVE" | "AUTHORISED";
  created_at: string;
  authorised_at: string | null;
  authorised_by: string | null;
  /** Null when a re-check found the driver wasn't short after all. */
  authorised_by_name: string | null;
  authorise_note: string | null;
}

export interface AuthoriseResult {
  drivers_released: number;
  holds_released: number;
  windows_reopened: number;
}

export interface CheckResult {
  day: string;
  drivers_short: number;
  holds_created: number;
  holds_updated: number;
  holds_cleared: number;
  /** Short drivers unlocked straight away because they had already paid the balance in. */
  already_paid?: number;
  /** Short drivers already released for that day (by an admin or an earlier payment). */
  released_before?: number;
}

export function listActiveHolds(search: string | undefined, signal?: AbortSignal) {
  return apiFetch<ActiveHolds>(`/payment-holds${toQuery({ search: search || undefined })}`, { signal });
}

export function listHoldHistory(params: { page?: number; page_size?: number; search?: string }, signal?: AbortSignal) {
  return apiFetch<Paginated<HoldHistoryItem>>(`/payment-holds/history${toQuery({ ...params, search: params.search || undefined })}`, { signal });
}

export function authoriseHolds(input: { driver_ids: string[]; note?: string; reopen_pickup: boolean }) {
  const note = input.note?.trim();
  return apiFetch<AuthoriseResult>("/payment-holds/authorise", {
    method: "POST",
    body: { driver_ids: input.driver_ids, reopen_pickup: input.reopen_pickup, ...(note ? { note } : {}) },
  });
}

export function checkHolds(day?: string) {
  return apiFetch<CheckResult>("/payment-holds/check", { method: "POST", body: day ? { day } : {} });
}
