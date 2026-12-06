"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ConfigPageHeader, EmptyState, ErrorState, Icon, SearchInput } from "@/components/dashboard/screen-kit";
import { TrackingMap } from "@/components/vehicle-tracking/tracking-map";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateRangePicker, lagosToday } from "@/components/ui/date-range-picker";
import { Field } from "@/components/ui/field";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import {
  autoLinkTrackers,
  getVehicleTracking,
  getVehicleTripHistory,
  listFleetTracking,
  listTrackerDevices,
  listVehicleCommands,
  sendVehicleCommand,
  updateVehicleTracker,
  type FleetTrackingItem,
  type TrackerOnlineStatus,
} from "@/lib/api/vehicle-tracking";
import { formatDateTime, formatRelative } from "@/lib/format";
import { useSearchState, useUrlState } from "@/lib/hooks/use-url-state";
import { queryKeys } from "@/lib/query/keys";
import { useCurrentUser } from "@/lib/query/user";

const STATUS_TONE: Record<TrackerOnlineStatus, "success" | "brand" | "neutral"> = { online: "success", ack: "brand", offline: "neutral" };
const STATUS_LABEL: Record<TrackerOnlineStatus, string> = { online: "Online", ack: "Acknowledged", offline: "Offline" };
const STATUS_ORDER: Record<string, number> = { online: 0, ack: 1, offline: 2, unlinked: 3 };

type Command = "engineStop" | "engineResume";

function errorText(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 502) return "The tracking provider is temporarily unavailable. Try again shortly.";
  if (error.status === 409) return "That tracker is already linked to another vehicle.";
  return error.message;
}

function statusKey(vehicle: FleetTrackingItem) {
  return vehicle.is_tracked ? vehicle.online ?? "offline" : "unlinked";
}

function StatusBadge({ vehicle }: { vehicle: FleetTrackingItem }) {
  if (!vehicle.is_tracked) return <Badge tone="neutral">No tracker</Badge>;
  const online = vehicle.online ?? "offline";
  return <Badge tone={STATUS_TONE[online]} dot>{STATUS_LABEL[online]}</Badge>;
}

function Seen({ value }: { value: string | null }) {
  if (!value) return <span>No updates yet</span>;
  return <time dateTime={value} title={formatDateTime(value)}>{formatRelative(value)}</time>;
}

/** Link a tracker to a vehicle, or swap it for another one. */
function TrackerDialog({ vehicle, onClose }: { vehicle: FleetTrackingItem | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const devices = useQuery({
    queryKey: queryKeys.vehicleTracking.devices,
    queryFn: ({ signal }) => listTrackerDevices(signal),
    enabled: vehicle !== null,
    staleTime: 30_000,
  });
  const selected = devices.data?.find((device) => String(device.id) === deviceId);
  const close = () => {
    setDeviceId("");
    setError(null);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      if (!vehicle || !selected) throw new Error("Pick a tracker first.");
      return updateVehicleTracker(vehicle.vehicle_id, { tracker_device_id: selected.id, tracker_imei: selected.imei });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicleTracking.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicles.all });
      toast.success(`Tracker linked to ${vehicle?.plate_number}.`);
      close();
    },
    onError: (reason) => setError(errorText(reason, "Couldn't link the tracker.")),
  });

  return (
    <Modal open={vehicle !== null} onClose={save.isPending ? () => {} : close} dismissible={!save.isPending} title={vehicle?.is_tracked ? "Change tracker" : "Link a tracker"} size="lg">
      {vehicle && <div className="space-y-4">
        <div className="rounded-lg bg-subtle p-3 text-sm"><strong>{vehicle.vehicle_name}</strong> · {vehicle.plate_number}</div>
        {devices.isError ? <Alert tone="error">{errorText(devices.error, "Couldn't load tracker devices.")}</Alert> : (
          <Select label="Tracker device" value={deviceId} onChange={(event) => setDeviceId(event.target.value)} disabled={devices.isLoading}>
            <option value="">{devices.isLoading ? "Loading trackers…" : "Select a tracker"}</option>
            {devices.data?.filter((device) => device.id !== vehicle.tracker_device_id).map((device) => (
              <option key={device.id} value={device.id}>{device.name} · {device.imei ?? `Device ${device.id}`} · {device.online}</option>
            ))}
          </Select>
        )}
        <p className="text-xs text-muted">
          Check that the device name and IMEI match the unit fitted in this vehicle.
          {vehicle.is_tracked && " The current tracker will be replaced."}
        </p>
        {error && <Alert tone="error">{error}</Alert>}
        <ModalActions>
          <Button variant="secondary" onClick={close} disabled={save.isPending}>Cancel</Button>
          <Button onClick={() => { setError(null); save.mutate(); }} loading={save.isPending} disabled={!selected}>
            {vehicle.is_tracked ? "Change tracker" : "Link tracker"}
          </Button>
        </ModalActions>
      </div>}
    </Modal>
  );
}

function UnlinkDialog({ vehicle, onClose }: { vehicle: FleetTrackingItem | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const unlink = useMutation({
    mutationFn: () => updateVehicleTracker(vehicle!.vehicle_id, null),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicleTracking.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicles.all });
      toast.success(`Tracker unlinked from ${vehicle?.plate_number}.`);
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open={vehicle !== null}
      onClose={() => { unlink.reset(); onClose(); }}
      onConfirm={() => unlink.mutate()}
      title={`Unlink the tracker from ${vehicle?.plate_number ?? "this vehicle"}?`}
      confirmLabel="Yes, unlink tracker"
      loading={unlink.isPending}
      error={unlink.error ? errorText(unlink.error, "Couldn't unlink the tracker. Please try again.") : null}
    >
      <p>
        We&apos;ll stop showing where <strong className="text-foreground">{vehicle?.vehicle_name}</strong> is, and its trips, until a tracker is linked again.
      </p>
      <p>The tracker device itself is not switched off or changed, and you can link it again at any time.</p>
      {vehicle?.tracker_imei && <p className="text-xs">Tracker IMEI: <span className="font-mono">{vehicle.tracker_imei}</span></p>}
    </ConfirmDialog>
  );
}

function CommandDialog({ vehicle, command, onClose }: { vehicle: FleetTrackingItem | null; command: Command | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setConfirmation("");
    setError(null);
    onClose();
  };
  const mutation = useMutation({
    mutationFn: () => sendVehicleCommand(vehicle!.vehicle_id, command!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicleTracking.all });
      toast.success(command === "engineStop" ? "Immobilizer command sent. Waiting for fresh telemetry." : "Resume command sent. Waiting for fresh telemetry.");
      close();
    },
    onError: (reason) => setError(errorText(reason, "The command could not be sent.")),
  });
  const stopping = command === "engineStop";
  return (
    <Modal open={vehicle !== null && command !== null} onClose={mutation.isPending ? () => {} : close} dismissible={!mutation.isPending} title={stopping ? "Immobilize vehicle?" : "Resume engine?"}>
      {vehicle && <div className="space-y-4">
        <Alert tone={stopping ? "error" : "info"}>
          {stopping ? "This sends a remote engine cutoff command. Only continue when the vehicle is safely stationary and the operator has verified the correct plate." : "This removes the immobilizer block. It does not start the engine."}
        </Alert>
        <p className="text-sm">Vehicle: <strong>{vehicle.vehicle_name} ({vehicle.plate_number})</strong></p>
        <Field label="Type CONFIRM to continue" value={confirmation} onChange={(event) => setConfirmation(event.target.value.toUpperCase().slice(0, 7))} autoComplete="off" />
        {error && <Alert tone="error">{error}</Alert>}
        <ModalActions>
          <Button variant="secondary" onClick={close} disabled={mutation.isPending}>Cancel</Button>
          <Button variant={stopping ? "danger" : "primary"} disabled={confirmation !== "CONFIRM"} loading={mutation.isPending} onClick={() => { setError(null); mutation.mutate(); }}>
            {stopping ? "Send immobilize command" : "Send resume command"}
          </Button>
        </ModalActions>
      </div>}
    </Modal>
  );
}

/** Opened from the list: the only place the map loads, so Google Maps is used on demand. */
function VehicleDetails({ vehicle, isAdmin, onClose, onLinkTracker, onUnlinkTracker, onCommand }: {
  vehicle: FleetTrackingItem | null;
  isAdmin: boolean;
  onClose: () => void;
  onLinkTracker: () => void;
  onUnlinkTracker: () => void;
  onCommand: (command: Command) => void;
}) {
  const today = lagosToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("23:59");
  const historyParams = { from_date: from, to_date: to, from_time: fromTime, to_time: toTime, snap_to_road: true };
  const tracked = Boolean(vehicle?.is_tracked);
  const live = useQuery({
    queryKey: queryKeys.vehicleTracking.detail(vehicle?.vehicle_id ?? ""),
    queryFn: ({ signal }) => getVehicleTracking(vehicle!.vehicle_id, signal),
    enabled: tracked,
    refetchInterval: 15_000,
  });
  const history = useQuery({
    queryKey: queryKeys.vehicleTracking.history(vehicle?.vehicle_id ?? "", historyParams),
    queryFn: ({ signal }) => getVehicleTripHistory(vehicle!.vehicle_id, historyParams, signal),
    enabled: tracked,
    retry: false,
  });
  const commands = useQuery({
    queryKey: queryKeys.vehicleTracking.commands(vehicle?.vehicle_id ?? ""),
    queryFn: ({ signal }) => listVehicleCommands(vehicle!.vehicle_id, signal),
    enabled: tracked && isAdmin,
    retry: false,
  });
  const telemetry = live.data ?? vehicle;
  const route = useMemo(
    () => history.data?.points.map((point, index) => ({ id: String(index), latitude: point.latitude, longitude: point.longitude, label: point.raw_time ?? point.time ?? "Route point", tone: "route" as const })) ?? [],
    [history.data],
  );
  const lat = telemetry?.latitude;
  const lng = telemetry?.longitude;
  const online = telemetry?.online ?? "offline";
  const plate = vehicle?.plate_number ?? "";
  const course = telemetry?.course ?? null;
  const points = useMemo(
    () => (lat != null && lng != null
      ? [{ id: "vehicle", latitude: lat, longitude: lng, label: plate, tone: online, heading: course, pulse: online === "online" }]
      : []),
    [lat, lng, plate, online, course],
  );
  const supports = (type: string) => commands.data?.some((item) => item.type === type) ?? false;
  const close = () => {
    setFrom(today);
    setTo(today);
    setFromTime("00:00");
    setToTime("23:59");
    onClose();
  };

  return <Modal open={vehicle !== null} onClose={close} title={vehicle?.vehicle_name ?? "Vehicle"} size="xl">
    {vehicle && <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md border border-border bg-subtle px-2 py-1 font-mono text-xs font-semibold">{vehicle.plate_number}</span>
        <StatusBadge vehicle={vehicle} />
        {telemetry?.is_blocked && <Badge tone="danger" dot>Immobilized</Badge>}
        <span className="text-xs text-muted">Last update: <Seen value={telemetry?.last_update_time ?? null} /></span>
      </div>

      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div className="flex items-center gap-3 rounded-xl border border-border p-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon name="user" className="size-4" /></span>
          <div className="min-w-0"><dt className="text-xs text-muted">Driver</dt><dd className="truncate font-medium">{vehicle.driver_name ?? "Not assigned"}</dd></div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-border p-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon name="mapPin" className="size-4" /></span>
          <div className="min-w-0"><dt className="text-xs text-muted">Where</dt><dd className="font-medium [overflow-wrap:anywhere]">{telemetry?.address ?? vehicle.location_state ?? "Unknown"}</dd></div>
        </div>
      </dl>

      {!tracked ? (
        <EmptyState icon="mapPin" title="No tracker linked" action={isAdmin ? <Button onClick={onLinkTracker}><Icon name="link" className="size-4" />Link a tracker</Button> : undefined}>
          Link a tracker to see where this vehicle is and the trips it has made.
        </EmptyState>
      ) : <>
        {live.isError && <Alert tone="error">{errorText(live.error, "Couldn't refresh live telemetry.")}</Alert>}

        <div className="relative overflow-hidden rounded-xl border border-border">
          <TrackingMap
            points={points}
            route={route}
            fitKey={`${vehicle.vehicle_id}:${from}:${to}:${fromTime}:${toTime}:${route.length > 0 ? "route" : "point"}`}
            className="h-[min(22rem,45dvh)] min-h-[15rem] sm:h-[24rem]"
            label={`Map of ${vehicle.plate_number}`}
            fallback="The details below still update live."
          />
          {points.length === 0 && !live.isLoading && (
            <p className="absolute inset-x-3 top-3 rounded-lg bg-surface/95 px-3 py-2 text-xs text-muted shadow-card">The tracker hasn&apos;t sent a location yet.</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Speed", `${telemetry?.speed ?? 0} km/h`],
            ["Battery", telemetry?.battery_level == null ? "Unavailable" : `${telemetry.battery_level}%`],
            ["Ignition", telemetry?.ignition == null ? "Unavailable" : telemetry.ignition ? "On" : "Off"],
            ["Distance", live.data?.total_distance_km == null ? "Unavailable" : `${live.data.total_distance_km} km`],
          ].map(([label, value]) => <div key={label} className="rounded-xl border border-border bg-subtle/40 p-3"><p className="text-xs font-semibold uppercase text-muted">{label}</p><p className="mt-1 font-semibold">{value}</p></div>)}
        </div>

        <section className="space-y-3 rounded-xl border border-border p-3 sm:p-4">
          <div>
            <h3 className="font-semibold">Trip history</h3>
            <p className="text-xs text-muted">The blue line on the map is where the vehicle went in this period.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <DateRangePicker compact allowAll={false} maxDate={today} from={from} to={to} onApply={(range) => { setFrom(range.from); setTo(range.to); }} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="From time" type="time" value={fromTime} onChange={(event) => setFromTime(event.target.value)} />
              <Field label="To time" type="time" value={toTime} onChange={(event) => setToTime(event.target.value)} />
            </div>
          </div>
          {history.isError && <Alert tone="info">{errorText(history.error, "Trip history is unavailable for this range.")}</Alert>}
          {history.isLoading && <p className="text-xs text-muted">Loading trips…</p>}
          {history.data && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Distance", history.data.distance_sum], ["Top speed", history.data.top_speed], ["Moving", history.data.move_duration], ["Stopped", history.data.stop_duration]].map(([label, value]) => <div key={label}><p className="text-xs text-muted">{label}</p><p className="font-medium">{value ?? "Unavailable"}</p></div>)}
          </div>}
        </section>
      </>}

      {isAdmin && tracked && <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:flex-wrap sm:justify-between">
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="secondary" onClick={onLinkTracker}><Icon name="swap" className="size-4" />Change tracker</Button>
          <Button variant="secondary" onClick={onUnlinkTracker}><Icon name="unlink" className="size-4" />Unlink tracker</Button>
        </div>
        {telemetry?.is_blocked
          ? <Button onClick={() => onCommand("engineResume")} disabled={!supports("engineResume")}>Resume engine</Button>
          : <Button variant="danger" onClick={() => onCommand("engineStop")} disabled={!supports("engineStop")}>Immobilize</Button>}
      </div>}
    </div>}
  </Modal>;
}

function VehicleRow({ vehicle, onOpen }: { vehicle: FleetTrackingItem; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3.5 text-left transition hover:bg-subtle/60 focus-visible:bg-subtle/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8.5rem_minmax(0,1.5fr)_7rem_1rem] md:items-center md:gap-4 md:px-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand min-[380px]:inline-flex"><Icon name="car" className="size-5" /></span>
          <div className="min-w-0">
            <p className="truncate font-medium">{vehicle.vehicle_name}</p>
            <p className="font-mono text-xs text-muted">{vehicle.plate_number}</p>
          </div>
        </div>
        <div className="justify-self-end md:order-3 md:justify-self-start"><StatusBadge vehicle={vehicle} /></div>
        <p className="col-span-2 flex min-w-0 items-center gap-1.5 text-sm md:order-2 md:col-span-1">
          <Icon name="user" className="size-3.5 shrink-0 text-muted md:hidden" />
          <span className={`truncate ${vehicle.driver_name ? "" : "text-muted"}`}>{vehicle.driver_name ?? "No driver assigned"}</span>
        </p>
        <p className="col-span-2 flex min-w-0 items-center gap-1.5 text-sm text-muted md:order-4 md:col-span-1">
          <Icon name="mapPin" className="size-3.5 shrink-0 md:hidden" />
          <span className="truncate">{vehicle.address ?? vehicle.location_state ?? "Unknown"}</span>
        </p>
        <p className="col-span-2 flex items-center justify-between gap-2 text-xs text-muted md:order-5 md:col-span-1 md:block md:text-right">
          <span>{vehicle.is_tracked ? <Seen value={vehicle.last_update_time} /> : "—"}</span>
          <span className="md:block">{vehicle.speed == null ? "" : `${vehicle.speed} km/h`}</span>
        </p>
        <span aria-hidden className="hidden text-muted transition group-hover:translate-x-0.5 group-hover:text-foreground md:order-6 md:block"><Icon name="chevronRight" className="size-4" /></span>
      </button>
    </li>
  );
}

export function VehicleTrackingPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const queryClient = useQueryClient();
  const toast = useToast();
  const url = useUrlState();
  const search = useSearchState(url, "q");
  const status = url.get("status");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [trackerVehicle, setTrackerVehicle] = useState<FleetTrackingItem | null>(null);
  const [unlinkVehicle, setUnlinkVehicle] = useState<FleetTrackingItem | null>(null);
  const [commandVehicle, setCommandVehicle] = useState<FleetTrackingItem | null>(null);
  const [command, setCommand] = useState<Command | null>(null);
  const [confirmAutoLink, setConfirmAutoLink] = useState(false);

  const fleet = useQuery({
    queryKey: queryKeys.vehicleTracking.fleet(true),
    queryFn: ({ signal }) => listFleetTracking(true, signal),
    enabled: isStaff,
    refetchInterval: 25_000,
    refetchIntervalInBackground: false,
  });
  const autoLink = useMutation({
    mutationFn: () => autoLinkTrackers(false),
    onSuccess: (result) => {
      setConfirmAutoLink(false);
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicleTracking.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.vehicles.all });
      toast.success(result.matched_count > 0 ? `Linked ${result.matched_count} tracker${result.matched_count === 1 ? "" : "s"}.` : "No new plate-number matches were found.");
    },
  });
  const all = useMemo(() => fleet.data ?? [], [fleet.data]);
  const items = useMemo(() => all
    .filter((vehicle) => {
      const term = search.committed.toLowerCase();
      const matchesTerm = !term || [vehicle.vehicle_name, vehicle.plate_number, vehicle.driver_name, vehicle.address, vehicle.location_state, vehicle.tracker_imei].some((value) => value?.toLowerCase().includes(term));
      return matchesTerm && (!status || statusKey(vehicle) === status);
    })
    .sort((a, b) => STATUS_ORDER[statusKey(a)] - STATUS_ORDER[statusKey(b)] || a.vehicle_name.localeCompare(b.vehicle_name)), [all, search.committed, status]);
  // Follows the live list, so the details reflect the latest refresh.
  const selected = selectedId ? all.find((item) => item.vehicle_id === selectedId) ?? null : null;

  if (!isStaff) return <AccessDenied />;
  const counts: Array<{ key: string; label: string; value: number }> = [
    { key: "", label: "All vehicles", value: all.length },
    { key: "online", label: "Online", value: all.filter((v) => statusKey(v) === "online").length },
    { key: "offline", label: "Offline", value: all.filter((v) => statusKey(v) === "offline").length },
    { key: "unlinked", label: "No tracker", value: all.filter((v) => statusKey(v) === "unlinked").length },
  ];

  return <div>
    <ConfigPageHeader
      icon="mapPin"
      showBackLink={false}
      title="Live vehicle tracking"
      description="Every vehicle, who's driving it and when it last reported. Open a vehicle to see it on the map and its trips."
      actions={isAdmin ? <Button variant="secondary" onClick={() => { autoLink.reset(); setConfirmAutoLink(true); }}><Icon name="link" className="size-4" />Auto-link trackers</Button> : undefined}
    />

    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {counts.map((count) => {
        const active = (status ?? "") === count.key;
        return (
          <button
            key={count.label}
            type="button"
            aria-pressed={active}
            onClick={() => url.set({ status: count.key })}
            className={`rounded-xl border bg-surface p-4 text-left shadow-card transition hover:border-brand/50 focus-visible:outline-2 focus-visible:outline-brand ${active ? "border-brand ring-3 ring-brand/15" : "border-border"}`}
          >
            <p className="text-xs font-semibold uppercase text-muted">{count.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{fleet.isLoading ? "–" : count.value}</p>
          </button>
        );
      })}
    </div>

    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <div className="grid gap-3 border-b border-border p-4 md:grid-cols-[minmax(0,1fr)_12rem]">
        <SearchInput value={search.text} onChange={search.setText} placeholder="Search vehicle, plate, driver or address" label="Search vehicles" />
        <Select label="Tracking status" hideLabel value={status ?? ""} onChange={(event) => url.set({ status: event.target.value })}>
          <option value="">All statuses</option><option value="online">Online</option><option value="ack">Acknowledged</option><option value="offline">Offline</option><option value="unlinked">No tracker</option>
        </Select>
      </div>
      {fleet.isLoading ? (
        <div role="status" aria-label="Loading vehicles" className="animate-pulse divide-y divide-border">
          {Array.from({ length: 6 }, (_, row) => <div key={row} className="h-[4.5rem] bg-subtle/40" />)}
        </div>
      ) : fleet.isError ? <ErrorState message={errorText(fleet.error, "Couldn't load fleet tracking.")} onRetry={() => fleet.refetch()} /> : items.length === 0 ? (
        <EmptyState icon="mapPin" title="No vehicles match">Try changing the search or status filter.</EmptyState>
      ) : <>
        <div aria-hidden className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8.5rem_minmax(0,1.5fr)_7rem_1rem] gap-4 border-b border-border bg-subtle/40 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-muted md:grid">
          <span>Vehicle</span><span>Driver</span><span>Status</span><span>Location</span><span className="text-right">Last update</span><span />
        </div>
        <ul className="divide-y divide-border">
          {items.map((vehicle) => <VehicleRow key={vehicle.vehicle_id} vehicle={vehicle} onOpen={() => setSelectedId(vehicle.vehicle_id)} />)}
        </ul>
        <p className="border-t border-border px-4 py-3 text-xs text-muted md:px-5">Showing {items.length} of {all.length} vehicles · refreshes every 25 seconds</p>
      </>}
    </section>

    <VehicleDetails
      key={selectedId ?? "none"}
      vehicle={selected}
      isAdmin={isAdmin}
      onClose={() => setSelectedId(null)}
      onLinkTracker={() => { setTrackerVehicle(selected); setSelectedId(null); }}
      onUnlinkTracker={() => { setUnlinkVehicle(selected); setSelectedId(null); }}
      onCommand={(next) => { setCommandVehicle(selected); setCommand(next); setSelectedId(null); }}
    />
    <TrackerDialog vehicle={trackerVehicle} onClose={() => setTrackerVehicle(null)} />
    <UnlinkDialog vehicle={unlinkVehicle} onClose={() => setUnlinkVehicle(null)} />
    <CommandDialog vehicle={commandVehicle} command={command} onClose={() => { setCommand(null); setCommandVehicle(null); }} />
    <ConfirmDialog
      open={confirmAutoLink}
      onClose={() => setConfirmAutoLink(false)}
      onConfirm={() => autoLink.mutate()}
      title="Link trackers automatically?"
      confirmLabel="Yes, link trackers"
      tone="primary"
      loading={autoLink.isPending}
      error={autoLink.error ? errorText(autoLink.error, "Couldn't auto-link trackers. Please try again.") : null}
    >
      <p>We&apos;ll ask the tracking provider for its list of trackers and link each one to the vehicle with the same plate number.</p>
      <p>Only vehicles without a tracker are changed. Vehicles that already have one are left as they are.</p>
    </ConfirmDialog>
  </div>;
}
