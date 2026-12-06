import { apiFetch } from "@/lib/api/browser";
import { toQuery } from "@/lib/api/configuration";
import type { MatchMethod, VarianceStatus } from "@/lib/api/bolt-variance";
import type { Pagination } from "@/lib/api/staff";

/**
 * Every ride synced from Bolt, with how it was paid. `settlement` says where
 * the money went: DVA = cash the driver owes us through their DVA, BOLT = paid
 * in the Bolt app (card, wallet or business), TERMINAL = card terminal,
 * NONE = not charged.
 */

export type Settlement = "DVA" | "BOLT" | "TERMINAL" | "NONE";
export type StatusGroup = "FINISHED" | "CANCELLED" | "NO_SHOW" | "MISSED" | "OTHER";
export type RideSort = "NEWEST" | "OLDEST" | "FARE_HIGH" | "FARE_LOW";
export type DriverSort = "FARES" | "RIDES" | "CASH" | "NAME";

export interface RideStop {
  type: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  arrived_at: string | null;
  departed_at: string | null;
}

export interface RideDriver {
  /** Our driver's user id, or `bolt:<uuid>` for a Bolt account not linked yet. */
  key: string | null;
  bolt_uuid: string | null;
  bolt_name: string | null;
  user_id: string | null;
  name: string;
  username: string | null;
  phone: string | null;
  plate_number: string | null;
  linked: boolean;
}

/** That day's DVA payments vs that day's Bolt cash, for a cash ride of a linked driver. */
export interface DvaCheck {
  day: string;
  bolt_cash: number;
  dva_amount: number;
  dva_transfers: number;
  variance: number;
  status: VarianceStatus;
}

export interface Ride {
  order_reference: string;
  status: string;
  status_group: StatusGroup;
  payment_method: string | null;
  settlement: Settlement;
  category_name: string | null;
  order_type: string | null;
  created_by: string | null;
  currency: string | null;
  fare: number | null;
  tip: number | null;
  booking_fee: number | null;
  toll_fee: number | null;
  cancellation_fee: number | null;
  distance_km: number | null;
  ride_duration_seconds: number | null;
  pickup_duration_seconds: number | null;
  rating: number | null;
  requested_at: string | null;
  accepted_at: string | null;
  picked_up_at: string | null;
  finished_at: string | null;
  ride_date: string;
  pickup_address: string | null;
  dropoff_address: string | null;
  stops: RideStop[];
  vehicle_plate: string | null;
  vehicle_model: string | null;
  cancel_reason: string | null;
  review_reason: string | null;
  /** Every field of Bolt's price block for this ride, as Bolt sent it (nested fields as `a.b`). */
  price_breakdown?: Record<string, number | string>;
  driver: RideDriver;
  dva_check: DvaCheck | null;
}

export interface RideTotals {
  requests: number;
  finished: number;
  cancelled: number;
  no_show: number;
  missed: number;
  completion_rate: number | null;
  fares: number;
  tips: number;
  cancellation_fees: number;
  distance_km: number;
  avg_fare: number | null;
  avg_distance_km: number | null;
  avg_duration_minutes: number | null;
  avg_rating: number | null;
  rated_rides: number;
  active_drivers: number;
}

export interface SettlementShare {
  settlement: Settlement;
  rides: number;
  fares: number;
  share: number | null;
}

export interface RideDay {
  day: string;
  rides: number;
  unfinished: number;
  fares: number;
  cash: number;
  bolt: number;
  terminal: number;
}

export interface DriverRideStats {
  key: string;
  user_id: string | null;
  bolt_uuid: string | null;
  name: string;
  username: string | null;
  phone: string | null;
  plate_number: string | null;
  linked: boolean;
  requests: number;
  rides: number;
  completion_rate: number | null;
  fares: number;
  cash: number;
  cash_rides: number;
  non_cash: number;
  distance_km: number;
  avg_rating: number | null;
  last_ride_at: string | null;
}

export interface RideSummary {
  date_from: string;
  date_to: string;
  totals: RideTotals;
  settlements: SettlementShare[];
  methods: Array<{ method: string; rides: number; fares: number }>;
  daily: RideDay[];
  /** Finished rides per Lagos hour, 0–23. */
  hourly: number[];
  categories: Array<{ name: string; rides: number; fares: number }>;
  top_drivers: DriverRideStats[];
  sync: { configured: boolean; last_success_at: string | null; synced_through: string | null };
}

export interface BoltAccount {
  uuid: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  status: string | null;
  match_method: MatchMethod;
}

export interface DriverDvaDay {
  day: string;
  cash: number;
  cash_rides: number;
  dva_amount: number;
  dva_transfers: number;
  variance: number;
  status: VarianceStatus;
}

export interface DriverRidesOverview {
  driver: {
    key: string;
    user_id: string | null;
    name: string;
    username: string | null;
    phone: string | null;
    plate_number: string | null;
    linked: boolean;
    bolt_accounts: BoltAccount[];
  };
  summary: RideSummary;
  dva: {
    /** False for a Bolt account not linked to one of our drivers. */
    available: boolean;
    cash: number;
    dva_amount: number;
    variance: number | null;
    status: VarianceStatus;
    days: DriverDvaDay[];
  };
}

export type RideFilters = {
  dateFrom: string;
  dateTo: string;
  driver?: string;
  /** Comma separated, e.g. "DVA,BOLT". */
  settlement?: string;
  statusGroup?: string;
  search?: string;
  /** A Bolt company id; leave out for every company. */
  company?: number;
};

const BASE = "/bolt-rides";

export function getRides(params: RideFilters & { sort?: RideSort; page?: number; page_size?: number }, signal?: AbortSignal) {
  return apiFetch<{ items: Ride[]; pagination: Pagination }>(`${BASE}${toQuery(params)}`, { signal });
}

export function getRidesSummary(params: RideFilters, signal?: AbortSignal) {
  return apiFetch<RideSummary>(`${BASE}/summary${toQuery(params)}`, { signal });
}

export async function exportRides(params: RideFilters & { sort?: RideSort; format: "xlsx" | "csv" }) {
  const file = await apiFetch<{ file_name: string; content_type: string; content_base64: string }>(`${BASE}/export${toQuery(params)}`);
  const bytes = Uint8Array.from(atob(file.content_base64), (char) => char.charCodeAt(0));
  return { fileName: file.file_name, blob: new Blob([bytes], { type: file.content_type }) };
}

export function getRideDrivers(params: { dateFrom: string; dateTo: string; search?: string; sort?: DriverSort; company?: number }, signal?: AbortSignal) {
  return apiFetch<DriverRideStats[]>(`${BASE}/drivers${toQuery(params)}`, { signal });
}

export function getDriverRidesOverview(key: string, range: { dateFrom: string; dateTo: string; company?: number }, signal?: AbortSignal) {
  return apiFetch<DriverRidesOverview>(`${BASE}/drivers/${encodeURIComponent(key)}${toQuery(range)}`, { signal });
}

/** Live from Bolt: what an online driver is doing right now. */
export type OnlineState = "waiting" | "on_ride" | "on_break" | "unknown";

export interface OnlineDriver {
  key: string;
  bolt_uuid: string;
  user_id: string | null;
  linked: boolean;
  name: string;
  bolt_name: string | null;
  username: string | null;
  phone: string | null;
  plate_number: string | null;
  company_id: number;
  company_name: string;
  state: OnlineState;
  state_since: string | null;
  lat: number | null;
  lng: number | null;
  vehicle: { plate: string | null; make: string | null; model: string | null; year: number | null; colour: string | null };
  categories: string[];
  cash_rides_enabled: boolean | null;
  current_order: {
    order_reference: string | null;
    state: string | null;
    category_name: string | null;
    price: number | null;
    currency: string | null;
    pickup_address: string | null;
    dropoff_address: string | null;
  } | null;
  scheduled_rides_today: number;
}

export interface OnlineDrivers {
  configured: boolean;
  fetched_at: string;
  refresh_seconds: number;
  companies_checked: number;
  errors: string[];
  counts: { total: number; waiting: number; on_ride: number; on_break: number; linked: number };
  drivers: OnlineDriver[];
}

export function getOnlineDrivers(params: { company?: number }, signal?: AbortSignal) {
  return apiFetch<OnlineDrivers>(`${BASE}/online${toQuery(params)}`, { signal });
}
