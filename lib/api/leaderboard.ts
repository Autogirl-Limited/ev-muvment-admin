import { apiFetch } from "@/lib/api/browser";
import { toQuery } from "@/lib/api/configuration";

export type LeaderboardMetric = "PAYMENTS" | "TOTAL_EARNED" | "EARNINGS_PER_HOUR";
/**
 * Where the numbers come from. DVA = transfers into the driver's DVA (default).
 * BOLT_* = finished Bolt rides of linked drivers: "payments" become rides and
 * naira becomes fares (BOLT_APP paid in the app, BOLT_CASH cash, BOLT_TERMINAL card terminal).
 */
export type LeaderboardSource = "DVA" | "BOLT_ALL" | "BOLT_APP" | "BOLT_CASH" | "BOLT_TERMINAL";

export interface LeaderboardEntry {
  /** Null when the driver has nothing to rank on yet (e.g. under an hour of recorded shifts for the hourly rate). */
  rank: number | null;
  previous_rank: number | null;
  /** previous_rank - rank: positive = climbed. */
  rank_change: number | null;
  user_id: string;
  first_name: string;
  last_name: string;
  username: string;
  vehicle_plate_number: string | null;
  payment_count: number;
  total_earned: number;
  average_payment: number;
  active_days: number;
  shift_days: number;
  hours_worked: number;
  earnings_per_hour: number | null;
  last_payment_at: string | null;
}

export interface LeaderboardTotals {
  ranked_drivers: number;
  drivers_without_payments: number;
  payment_count: number;
  total_earned: number;
  hours_worked: number;
  earnings_per_hour: number | null;
  previous_payment_count: number;
  previous_total_earned: number;
}

export interface Leaderboard {
  metric: LeaderboardMetric;
  source: LeaderboardSource;
  company_id: number | null;
  date_from: string;
  date_to: string;
  previous_date_from: string;
  previous_date_to: string;
  generated_at: string;
  entries: LeaderboardEntry[];
  totals: LeaderboardTotals;
}

export interface LeaderboardFilters {
  metric: LeaderboardMetric;
  dateFrom: string;
  dateTo: string;
  source?: LeaderboardSource;
  company?: number;
}

export function getLeaderboard(filters: LeaderboardFilters, signal?: AbortSignal) {
  return apiFetch<Leaderboard>(`/leaderboards/admin${toQuery({ ...filters })}`, { signal });
}
