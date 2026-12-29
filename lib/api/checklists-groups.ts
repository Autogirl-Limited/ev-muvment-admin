import { apiFetch } from "@/lib/api/browser";
import { toQuery, type ListCatalogueParams } from "@/lib/api/configuration";
import type { Paginated } from "@/lib/api/staff";

// ---------- Checklist settings ----------
export type AIProvider = "DEEPSEEK" | "GEMINI" | "OPENAI";

export interface ChecklistLocation {
  /** The checklist point's name. */
  name?: string | null;
  address: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
}

export interface PhaseSettings {
  /** "HH:MM:SS", Nigeria wall-clock time (UTC+1). */
  start_time: string;
  end_time: string;
  /** Only the first point that serves the phase; use `points`. `null` means the phase is not geofenced. */
  location: ChecklistLocation | null;
}

export interface PointWindow {
  start_time: string;
  end_time: string;
}

export interface PointPhase {
  /** Whether drivers can do this checklist at the point. */
  enabled: boolean;
  /** The point's own times; `null` follows the settings it belongs to. */
  window: PointWindow | null;
}

/** A place drivers can do their pick-up and/or drop-off checklist. */
export interface ChecklistPointInput {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  pick_up: PointPhase;
  drop_off: PointPhase;
}

export interface ChecklistPoint extends ChecklistPointInput {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface ChecklistSettings {
  id: string;
  created_at: string;
  updated_at: string;
  pick_up: PhaseSettings;
  drop_off: PhaseSettings;
  /** Oldest first. A driver can use any point that serves the phase. */
  points: ChecklistPoint[];
  grace_minutes: number;
  ai_provider: AIProvider;
  /** The override staff set; `null` means the provider's default model. */
  ai_model: string | null;
  /** Read-only: the model that will actually run. */
  ai_model_in_use: string;
  updated_by: string | null;
}

export interface UpdatePhaseSettings {
  start_time?: string;
  end_time?: string;
}

/**
 * Unlike the other PATCH endpoints, `null` is meaningful here (`ai_model: null`
 * resets), so this body must be sent exactly as built.
 */
export interface UpdateChecklistSettingsRequest {
  pick_up?: UpdatePhaseSettings;
  drop_off?: UpdatePhaseSettings;
  grace_minutes?: number;
  ai_provider?: AIProvider;
  ai_model?: string | null;
}

export function getChecklistSettings(signal?: AbortSignal) {
  return apiFetch<ChecklistSettings>("/checklist-settings", { signal });
}

// ---------- Groups ----------
export const ACCOUNTS_TEAM_GROUP_NAME = "ACCOUNTS TEAM";

/** The API finds this group by name to decide who gets live payment alerts. */
export const isAccountsTeam = (name: string) => name.trim().toUpperCase() === ACCOUNTS_TEAM_GROUP_NAME;

/** Everyone in this group is emailed the daily DVA payments spreadsheet at 2 AM. */
export const DAILY_REPORT_GROUP_NAME = "DVA DAILY REPORT";
export const isDailyReportGroup = (name: string) => name.trim().toUpperCase() === DAILY_REPORT_GROUP_NAME;

/** Emailed each morning at 5 AM: Bolt cash vs DVA payments, per driver. */
export const BOLT_VARIANCE_GROUP_NAME = "BOLT VARIANCE REPORT";
export const isBoltVarianceGroup = (name: string) => name.trim().toUpperCase() === BOLT_VARIANCE_GROUP_NAME;

/** Groups that receive a report email, and so can include outside email addresses too. */
export const isReportGroup = (name: string) => isDailyReportGroup(name) || isBoltVarianceGroup(name);

/** Groups whose members see every driver's payments, so drivers can't join them. */
export const isStaffOnlyGroup = (name: string) => isAccountsTeam(name) || isReportGroup(name);

/** An email address on a group that doesn't belong to an app user (e.g. finance@...). */
export interface GroupExternalEmail {
  id: string;
  email: string;
  name: string | null;
  added_by: string | null;
  created_at: string;
}

export interface GroupMember {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  user_type: "ADMIN" | "ACCOUNT_OFFICER" | "RELATIONSHIP_OFFICER" | "DRIVER";
  email: string | null;
  phone_number: string | null;
}

export interface Group {
  id: string;
  created_at: string;
  updated_at: string;
  name: string;
  description: string | null;
  created_by: string | null;
  member_count: number;
  /** Only populated by `GET /groups/{id}`. */
  members: GroupMember[] | null;
  /** Outside email addresses. Only populated by `GET /groups/{id}`. */
  external_emails?: GroupExternalEmail[] | null;
}

export function listGroups(params: ListCatalogueParams, signal?: AbortSignal) {
  return apiFetch<Paginated<Group>>(`/groups${toQuery({ ...params })}`, { signal });
}

export function getGroup(id: string, signal?: AbortSignal) {
  return apiFetch<Group>(`/groups/${id}`, { signal });
}

export function createGroup(input: { name: string; description: string }) {
  const description = input.description.trim();
  return apiFetch<Group>("/groups", {
    method: "POST",
    body: { name: input.name.trim(), ...(description ? { description } : {}) },
  });
}

export function deleteGroup(id: string) {
  return apiFetch<null>(`/groups/${id}`, { method: "DELETE" });
}

export function addGroupMember(groupId: string, userId: string) {
  return apiFetch<null>(`/groups/${groupId}/members`, { method: "POST", body: { user_id: userId } });
}

export function removeGroupMember(groupId: string, userId: string) {
  return apiFetch<null>(`/groups/${groupId}/members/${userId}`, { method: "DELETE" });
}

export function addGroupEmail(groupId: string, input: { email: string; name?: string }) {
  const name = input.name?.trim();
  return apiFetch<GroupExternalEmail>(`/groups/${groupId}/emails`, {
    method: "POST",
    body: { email: input.email.trim(), ...(name ? { name } : {}) },
  });
}

export function removeGroupEmail(groupId: string, emailId: string) {
  return apiFetch<null>(`/groups/${groupId}/emails/${emailId}`, { method: "DELETE" });
}

/** A user as returned by the admin-only `GET /users` search. */
export interface UserSearchResult extends GroupMember {
  is_active: boolean;
}

export function searchUsers(searchTerm: string, signal?: AbortSignal) {
  return apiFetch<Paginated<UserSearchResult>>(
    `/users${toQuery({ page: 1, page_size: 20, searchTerm: searchTerm.trim() || undefined })}`,
    { signal },
  );
}
