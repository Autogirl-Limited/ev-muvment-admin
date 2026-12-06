"use client";

import { useEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { bearing, CAR_MARKER_SIZE, carMarkerUrl } from "@/components/vehicle-tracking/car-marker";

export interface TrackingMapPoint {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  tone?: "online" | "ack" | "offline" | "route";
  /** Direction of travel in degrees clockwise from north; the car turns to face it. */
  heading?: number | null;
  /** A soft ring pulses around the car (used for the one vehicle being looked at). */
  pulse?: boolean;
}

type LatLng = { lat: number; lng: number };

interface MapsMarker {
  addListener: (name: string, callback: () => void) => void;
  setMap: (map: MapsMap | null) => void;
  setPosition: (point: LatLng) => void;
  setIcon: (icon: unknown) => void;
  setTitle: (title: string) => void;
}

interface MapsApi {
  Map: new (node: HTMLElement, options: Record<string, unknown>) => MapsMap;
  Marker: new (options: Record<string, unknown>) => MapsMarker;
  Polyline: new (options: Record<string, unknown>) => { setMap: (map: null) => void };
  LatLngBounds: new () => { extend: (point: LatLng) => void };
  Size: new (width: number, height: number) => unknown;
  Point: new (x: number, y: number) => unknown;
  SymbolPath?: { CIRCLE: number; FORWARD_CLOSED_ARROW: number };
}

interface MapsMap {
  fitBounds: (bounds: unknown, padding?: number) => void;
  setCenter: (point: { lat: number; lng: number }) => void;
  setZoom: (zoom: number) => void;
}

declare global {
  interface Window {
    google?: { maps: MapsApi };
  }
}

let mapsPromise: Promise<MapsApi> | null = null;

function loadMaps() {
  if (window.google?.maps) return Promise.resolve(window.google.maps);
  if (mapsPromise) return mapsPromise;
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key || key === "changeme") return Promise.reject(new Error("Google Maps is not configured."));

  mapsPromise = new Promise<MapsApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-ev-google-maps]");
    const script = existing ?? document.createElement("script");
    const onLoad = () => window.google?.maps ? resolve(window.google.maps) : reject(new Error("Google Maps did not load."));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", () => reject(new Error("Google Maps is unavailable.")), { once: true });
    if (!existing) {
      script.dataset.evGoogleMaps = "true";
      script.async = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;
      document.head.appendChild(script);
    }
  });
  return mapsPromise;
}

const COLORS = { online: "#16a34a", ack: "#d97706", offline: "#64748b", route: "#2563eb" } as const;

interface LiveMarker {
  marker: MapsMarker;
  position: LatLng;
  heading: number;
  iconKey: string;
  frame: number | null;
  onClick: () => void;
}

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Slide a car from where it was to where it is now, rather than jumping. */
function glide(entry: LiveMarker, to: LatLng) {
  if (entry.frame != null) cancelAnimationFrame(entry.frame);
  const from = entry.position;
  entry.position = to;
  const far = Math.abs(from.lat - to.lat) > 0.05 || Math.abs(from.lng - to.lng) > 0.05;
  if (reduceMotion() || far) {
    entry.marker.setPosition(to);
    entry.frame = null;
    return;
  }
  const started = performance.now();
  const duration = 1200;
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / duration);
    const eased = 1 - (1 - t) ** 3;
    entry.marker.setPosition({ lat: from.lat + (to.lat - from.lat) * eased, lng: from.lng + (to.lng - from.lng) * eased });
    entry.frame = t < 1 ? requestAnimationFrame(step) : null;
  };
  entry.frame = requestAnimationFrame(step);
}

export function TrackingMap({
  points,
  route = [],
  onSelect,
  fitKey,
  focus,
  className = "min-h-[28rem]",
  label = "Vehicle tracking map",
  fallback = "Live vehicle data remains available in the list.",
}: {
  points: TrackingMapPoint[];
  route?: TrackingMapPoint[];
  onSelect?: (id: string) => void;
  /** When set, the map only re-fits to the points when this changes, so live refreshes don't move a view the user zoomed. */
  fitKey?: string;
  /** Centre and zoom on this spot (e.g. a driver picked from a list). */
  focus?: { lat: number; lng: number; at: number } | null;
  className?: string;
  label?: string;
  fallback?: string;
}) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<MapsMap | null>(null);
  const fitted = useRef<string | null>(null);
  const overlays = useRef<Array<{ setMap: (map: null) => void }>>([]);
  const cars = useRef(new Map<string, LiveMarker>());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMaps()
      .then((api) => {
        if (cancelled || !node.current) return;
        if (!map.current) {
          map.current = new api.Map(node.current, {
            center: { lat: 9.082, lng: 8.6753 },
            zoom: 6,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
            clickableIcons: false,
          });
        }
        overlays.current.forEach((overlay) => overlay.setMap(null));
        overlays.current = [];
        const bounds = new api.LatLngBounds();
        const allPoints = route.length > 0 ? route : points;
        allPoints.forEach((point) => bounds.extend({ lat: point.latitude, lng: point.longitude }));

        // Cars stay on the map between refreshes: they glide to the new spot and turn to face where they're going.
        const seen = new Set<string>();
        points.forEach((point) => {
          seen.add(point.id);
          const position = { lat: point.latitude, lng: point.longitude };
          const existing = cars.current.get(point.id);
          const moved = existing && (existing.position.lat !== position.lat || existing.position.lng !== position.lng);
          const heading = point.heading != null && Number.isFinite(point.heading)
            ? point.heading
            : moved ? bearing(existing.position, position) : existing?.heading ?? 0;
          const color = COLORS[point.tone ?? "offline"];
          const iconKey = `${color}:${Math.round(heading)}:${point.pulse ? 1 : 0}`;
          const icon = () => ({
            url: carMarkerUrl({ color, heading, pulse: point.pulse }),
            scaledSize: new api.Size(CAR_MARKER_SIZE, CAR_MARKER_SIZE),
            anchor: new api.Point(CAR_MARKER_SIZE / 2, CAR_MARKER_SIZE / 2),
          });
          if (existing) {
            existing.heading = heading;
            existing.onClick = () => onSelect?.(point.id);
            if (existing.iconKey !== iconKey) {
              existing.marker.setIcon(icon());
              existing.iconKey = iconKey;
            }
            existing.marker.setTitle(point.label);
            if (moved) glide(existing, position);
            return;
          }
          const marker = new api.Marker({
            map: map.current,
            position,
            title: point.label,
            icon: icon(),
            // Drawn as real images so the pulse animates and the car stays sharp.
            optimized: false,
            zIndex: point.pulse ? 1000 : undefined,
          });
          const entry: LiveMarker = { marker, position, heading, iconKey, frame: null, onClick: () => onSelect?.(point.id) };
          marker.addListener("click", () => entry.onClick());
          cars.current.set(point.id, entry);
        });
        cars.current.forEach((entry, id) => {
          if (seen.has(id)) return;
          if (entry.frame != null) cancelAnimationFrame(entry.frame);
          entry.marker.setMap(null);
          cars.current.delete(id);
        });

        if (route.length > 1) {
          const line = new api.Polyline({
            map: map.current,
            path: route.map((point) => ({ lat: point.latitude, lng: point.longitude })),
            geodesic: true,
            strokeColor: COLORS.route,
            strokeOpacity: 0.9,
            strokeWeight: 4,
            // Small arrows along the line show which way the trip went.
            icons: api.SymbolPath
              ? [{ icon: { path: api.SymbolPath.FORWARD_CLOSED_ARROW, scale: 2.4, strokeColor: "#ffffff", strokeWeight: 1, fillColor: COLORS.route, fillOpacity: 1 }, offset: "40px", repeat: "120px" }]
              : undefined,
          });
          overlays.current.push(line);
          const start = route[0];
          const startDot = new api.Marker({
            map: map.current,
            position: { lat: start.latitude, lng: start.longitude },
            title: `Trip start · ${start.label}`,
            icon: api.SymbolPath
              ? { path: api.SymbolPath.CIRCLE, scale: 6, fillColor: "#ffffff", fillOpacity: 1, strokeColor: COLORS.route, strokeWeight: 3 }
              : undefined,
            zIndex: 1,
          });
          overlays.current.push(startDot);
        }
        const shouldFit = fitKey === undefined || (allPoints.length > 0 && fitted.current !== fitKey);
        if (shouldFit) {
          if (allPoints.length === 1) {
            map.current.setCenter({ lat: allPoints[0].latitude, lng: allPoints[0].longitude });
            map.current.setZoom(15);
          } else if (allPoints.length > 1) {
            map.current.fitBounds(bounds, 56);
          }
          if (fitKey !== undefined) fitted.current = fitKey;
        }
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Map unavailable."));
    return () => { cancelled = true; };
  }, [onSelect, points, route, fitKey]);

  useEffect(() => {
    const live = cars.current;
    return () => {
      live.forEach((entry) => {
        if (entry.frame != null) cancelAnimationFrame(entry.frame);
        entry.marker.setMap(null);
      });
      live.clear();
    };
  }, []);

  useEffect(() => {
    if (!focus || !map.current) return;
    map.current.setCenter({ lat: focus.lat, lng: focus.lng });
    map.current.setZoom(15);
  }, [focus]);

  if (error) return <div className={`flex items-center justify-center bg-subtle/40 p-6 ${className}`}><Alert tone="error">{error} {fallback}</Alert></div>;
  return <div ref={node} className={`w-full bg-subtle ${className}`} aria-label={label} />;
}
