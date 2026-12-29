"use client";

import { useMemo } from "react";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { STAFF_ROLES, deleteUser, eraseDriver, getDeletedDriver, getUser, listAllUsers, listDeletedDrivers, listUserPasskeys, restoreDriver, updateUser, type ManagedUser, type StaffRole } from "@/lib/api/users";
import { CACHE, LIST_PAGE_SIZE } from "./cache";
import { queryKeys } from "./keys";

export type Roster = "DRIVER" | "STAFF";

const newestFirst = (a: ManagedUser, b: ManagedUser) => b.created_at.localeCompare(a.created_at);

async function loadRoster(roster: Roster, signal?: AbortSignal) {
  if (roster === "DRIVER") return listAllUsers("DRIVER", signal);
  const groups = await Promise.all(STAFF_ROLES.map((role) => listAllUsers(role, signal)));
  return groups.flat().sort(newestFirst);
}

/** Every driver, or every staff member (all three staff roles), newest first. Admin-only endpoint. */
export function useRoster(roster: Roster, enabled = true) {
  return useQuery({
    queryKey: queryKeys.users.roster(roster),
    queryFn: ({ signal }) => loadRoster(roster, signal),
    enabled,
    refetchOnWindowFocus: true,
    ...CACHE.list,
  });
}

const loadedUsers = (results: UseQueryResult<ManagedUser>[]) => results.flatMap((result) => result.data ?? []);

/**
 * Drivers by id: the roster, plus any of `ids` it doesn't have. Deleted drivers aren't in the
 * roster, but their records still need a name ("Deleted user" once permanently deleted).
 */
export function useDriverDirectory(ids: string[], enabled = true) {
  const roster = useRoster("DRIVER", enabled);
  const known = useMemo(() => new Map((roster.data ?? []).map((driver) => [driver.id, driver])), [roster.data]);
  const missing = roster.data ? [...new Set(ids)].filter((id) => id && !known.has(id)) : [];
  const extra = useQueries({
    queries: missing.map((id) => ({
      queryKey: queryKeys.users.detail(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => getUser(id, signal),
      enabled,
      retry: false,
      ...CACHE.reference,
    })),
    combine: loadedUsers,
  });
  return useMemo(() => new Map([...known, ...extra.map((driver) => [driver.id, driver] as const)]), [known, extra]);
}

export function useManagedUser(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.users.detail(id),
    queryFn: ({ signal }) => getUser(id, signal),
    enabled,
    refetchOnWindowFocus: true,
    ...CACHE.live,
  });
}

export function useUserPasskeys(id: string) {
  return useQuery({
    queryKey: queryKeys.userPasskeys(id),
    queryFn: ({ signal }) => listUserPasskeys(id, signal),
    refetchOnWindowFocus: true,
    ...CACHE.live,
  });
}

/** Any change to a user can move rosters, the detail page, vehicle assignments and wallet figures. */
export function useRefreshPeople() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.vehicles.all });
  };
}

export function useUpdateUser() {
  const refresh = useRefreshPeople();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { user_type?: StaffRole; is_active?: boolean } }) => updateUser(id, patch),
    onSuccess: refresh,
  });
}

export function useDeleteUser() {
  const refresh = useRefreshEverything();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteUser(id),
    onSuccess: (_, id) => {
      // Drop the record first so its open detail page doesn't refetch into a 404 while navigating away.
      queryClient.removeQueries({ queryKey: queryKeys.users.detail(id) });
      refresh();
    },
  });
}

/**
 * A driver's name and vehicle show up on nearly every screen, so deleting, restoring or erasing
 * one marks everything stale. The open dialog's own entry is left out: it's gone from the bin.
 */
function useRefreshEverything() {
  const queryClient = useQueryClient();
  const [scope, item] = queryKeys.users.recycleBinItem("");
  return () => {
    void queryClient.invalidateQueries({ predicate: ({ queryKey }) => !(queryKey[0] === scope && queryKey[1] === item) });
  };
}

export function useRecycleBin(filters: { page: number; searchTerm?: string }, enabled = true) {
  return useQuery({
    queryKey: queryKeys.users.recycleBin(filters),
    queryFn: ({ signal }) => listDeletedDrivers({ ...filters, page_size: LIST_PAGE_SIZE }, signal),
    enabled,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    ...CACHE.live,
  });
}

/** Always read fresh: the confirmation dialogs act on it (is the vehicle still free, any unfinished top-up). */
export function useDeletedDriver(id: string) {
  return useQuery({
    queryKey: queryKeys.users.recycleBinItem(id),
    queryFn: ({ signal }) => getDeletedDriver(id, signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useRestoreDriver() {
  const refresh = useRefreshEverything();
  return useMutation({
    mutationFn: ({ id, returnVehicle }: { id: string; returnVehicle: boolean }) => restoreDriver(id, returnVehicle),
    onSuccess: refresh,
  });
}

export function useEraseDriver() {
  const refresh = useRefreshEverything();
  return useMutation({ mutationFn: (id: string) => eraseDriver(id), onSuccess: refresh });
}
