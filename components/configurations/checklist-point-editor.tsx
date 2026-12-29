"use client";

import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";

import { PlaceSearch } from "@/components/configurations/place-search";
import { Icon } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { TimeField } from "@/components/ui/time-field";
import { ApiError } from "@/lib/api/browser";
import type { ChecklistPoint } from "@/lib/api/checklists-groups";
import { addChecklistPoint, replaceChecklistPoint, type StateChecklistSettings } from "@/lib/api/states";
import { PHASES, PHASE_LABEL, trimSeconds, windowText, type FormErrors, type Phase } from "@/lib/checklist-form";
import {
  RADIUS_STOPS,
  parseNumber,
  pinOf,
  pointToForm,
  toPointInput,
  validatePoint,
  type PointForm,
  type PointPhaseForm,
} from "@/lib/checklist-point-form";
import { useDebounced } from "@/lib/hooks/use-debounced";

const PAIR = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/;
const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

const metres = (value: number) => `${value.toLocaleString("en-NG")} m`;

function zoomForRadius(radius: number) {
  const steps: [number, number][] = [[80, 18], [180, 17], [400, 16], [900, 15], [1800, 14], [3500, 13]];
  return steps.find(([limit]) => radius <= limit)?.[1] ?? 12;
}

/** Google Maps embed centred on the pin; the radius sets the zoom so the allowed area stays readable. */
function mapUrl(latitude: number, longitude: number, radius: number) {
  if (!GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY === "changeme") return null;
  const center = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}&q=${encodeURIComponent(center)}&zoom=${zoomForRadius(radius)}&maptype=roadmap`;
}

/** Map an API failure back to form fields. Empty when it isn't about a field. */
function serverErrors(error: unknown): FormErrors {
  if (!(error instanceof ApiError)) return {};
  if (error.status === 409) return { name: error.message };
  const mapped: FormErrors = {};
  for (const [path, issue] of Object.entries(error.fieldErrors)) {
    const window = /^(pick_up|drop_off)\b/.exec(path);
    const field = window ? `${window[1]}.window` : path === "radius_meters" ? "radius" : path === "latitude" || path === "longitude" ? "pin" : path;
    if (window || ["name", "address", "radius", "pin"].includes(field)) mapped[field] ??= issue;
  }
  return mapped;
}

function MapPreview({ form }: { form: PointForm }) {
  const pin = pinOf(form);
  const radius = parseNumber(form.radius) ?? 200;
  // Reload the map only once edits pause.
  const src = useDebounced(pin ? mapUrl(pin.latitude, pin.longitude, radius) : null, 500);

  if (!pin || !src) {
    return (
      <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-subtle/40 px-6 text-center text-sm text-muted lg:h-full lg:min-h-72">
        <Icon name="mapPin" className="size-6" />
        {pin ? "The map preview isn't available, but the pin is set." : "The map appears here once you choose a place."}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 lg:h-full">
      <iframe
        key={src}
        title="The point on Google Maps"
        src={src}
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
        className="block h-52 w-full rounded-xl border border-border bg-subtle lg:h-auto lg:min-h-72 lg:flex-1"
      />
      <a
        href={`https://www.google.com/maps/search/?api=1&query=${pin.latitude},${pin.longitude}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 self-start text-xs font-medium text-brand hover:underline pointer-coarse:py-2"
      >
        Check the pin in Google Maps
        <Icon name="external" className="size-3.5" />
      </a>
    </div>
  );
}

function PhaseSetup({
  phase,
  value,
  followed,
  followLabel,
  error,
  onChange,
}: {
  phase: Phase;
  value: PointPhaseForm;
  /** The times it follows when it has none of its own, e.g. "06:00–07:00". */
  followed: string;
  followLabel: string;
  error?: string;
  onChange: (next: PointPhaseForm) => void;
}) {
  const label = PHASE_LABEL[phase];
  const errorId = `${phase}-window-error`;
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">{label}</h4>
          <p className="text-xs text-muted">{value.enabled ? `Drivers can do their ${label.toLowerCase()} here.` : `Not used for ${label.toLowerCase()}.`}</p>
        </div>
        <Switch checked={value.enabled} onChange={(enabled) => onChange({ ...value, enabled })} label={`Use this point for ${label.toLowerCase()}`} />
      </div>
      {value.enabled && (
        <>
          <Segmented
            label={`${label} times`}
            value={value.ownTime ? "own" : "follow"}
            onChange={(choice) => onChange({ ...value, ownTime: choice === "own" })}
            options={[
              { value: "follow", label: followLabel },
              { value: "own", label: "Own times" },
            ]}
          />
          {value.ownTime ? (
            <div>
              <div className="grid grid-cols-2 gap-3">
                <TimeField label="Opens" value={value.start} onChange={(start) => onChange({ ...value, start })} invalid={Boolean(error)} describedBy={error ? errorId : undefined} />
                <TimeField label="Closes" value={value.end} onChange={(end) => onChange({ ...value, end })} invalid={Boolean(error)} describedBy={error ? errorId : undefined} />
              </div>
              {error && <p id={errorId} className="mt-1.5 text-xs text-danger">{error}</p>}
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm">
              <Icon name="clock" className="size-4 shrink-0 text-muted" />
              <span><strong className="font-semibold tabular-nums">{followed}</strong> <span className="text-muted">and changes when those times do</span></span>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

interface EditorProps {
  /** `null` adds a new point. */
  point: ChecklistPoint | null;
  settings: StateChecklistSettings;
  /** `null` = the global default. */
  stateId: string | null;
  scopeName: string;
  onClose: () => void;
  onSaved: (settings: StateChecklistSettings, name: string) => void;
}

/** Mount it to open it; it starts from `point` each time. */
export function ChecklistPointEditor({ point, settings, stateId, scopeName, onClose, onSaved }: EditorProps) {
  const [initial] = useState(() => pointToForm(settings, point));
  const [form, setForm] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [fromServer, setFromServer] = useState<FormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const problems = validatePoint(form, settings.points.filter((other) => other.id !== point?.id));
  // Time errors show straight away; "you haven't filled this in yet" waits for the save.
  const errors: FormErrors = submitted ? { ...problems, ...fromServer } : { "pick_up.window": problems["pick_up.window"], "drop_off.window": problems["drop_off.window"] };
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const showCoordinates = byHand || Boolean(form.latitude || form.longitude);

  const edit = (changes: Partial<PointForm>) => {
    setForm((current) => ({ ...current, ...changes }));
    setFromServer({});
    setFailure(null);
  };

  const save = useMutation({
    mutationFn: () => {
      const input = toPointInput(form);
      return point ? replaceChecklistPoint(point.id, input) : addChecklistPoint(stateId ?? undefined, input);
    },
    onSuccess: (saved) => onSaved(saved, form.name.trim()),
    onError: (error) => {
      const mapped = serverErrors(error);
      if (Object.keys(mapped).length) setFromServer(mapped);
      else setFailure(error instanceof ApiError ? error.message : "Couldn't save this point. Try again.");
    },
  });

  const submit = () => {
    setSubmitted(true);
    if (problems.pin) setByHand(true);
    if (Object.keys(problems).length === 0) save.mutate();
  };

  const useMyLocation = () => {
    if (!("geolocation" in navigator)) return setNotice("This browser can't share your location.");
    setLocating(true);
    setNotice(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        edit({ latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) });
      },
      () => {
        setLocating(false);
        setNotice("Couldn't get your location. Check the browser's location permission.");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const radius = parseNumber(form.radius) ?? RADIUS_STOPS[0];

  return (
    // With unsaved edits, only Cancel closes it: a stray click or Esc shouldn't lose them.
    <Modal open onClose={onClose} dismissible={!dirty && !save.isPending} title={point ? `Edit ${point.name}` : `Add a point to ${scopeName}`} size="xl">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-6"
      >
        <Section title="Where is it?">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <div className="space-y-1.5">
                <PlaceSearch
                  onChoose={(place) =>
                    edit({
                      name: form.name.trim() ? form.name : place.name.slice(0, 100),
                      address: place.address.slice(0, 255),
                      latitude: place.latitude.toFixed(6),
                      longitude: place.longitude.toFixed(6),
                    })
                  }
                />
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <button type="button" onClick={useMyLocation} disabled={locating} className="inline-flex items-center gap-1.5 rounded-md py-1 text-xs font-medium text-brand hover:underline disabled:opacity-60 pointer-coarse:py-2.5">
                    <Icon name="crosshair" className="size-3.5" />
                    {locating ? "Finding you..." : "Use where I am now"}
                  </button>
                  {!showCoordinates && (
                    <button type="button" onClick={() => setByHand(true)} className="rounded-md py-1 text-xs font-medium text-brand hover:underline pointer-coarse:py-2.5">
                      Enter coordinates
                    </button>
                  )}
                </div>
                {notice && <Alert tone="info">{notice}</Alert>}
              </div>

              {showCoordinates && (
                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field
                      label="Latitude"
                      inputMode="decimal"
                      value={form.latitude}
                      onChange={(event) => {
                        // Pasting "6.5244, 3.3792" from a map fills both boxes.
                        const pair = PAIR.exec(event.target.value);
                        edit(pair ? { latitude: pair[1], longitude: pair[2] } : { latitude: event.target.value });
                      }}
                      aria-invalid={errors.pin ? true : undefined} className="aria-invalid:border-danger"
                      placeholder="6.5244"
                      autoComplete="off"
                    />
                    <Field label="Longitude" inputMode="decimal" value={form.longitude} onChange={(event) => edit({ longitude: event.target.value })} aria-invalid={errors.pin ? true : undefined} className="aria-invalid:border-danger" placeholder="3.3792" autoComplete="off" />
                  </div>
                  {errors.pin && <p role="alert" className="mt-1.5 text-xs text-danger">{errors.pin}</p>}
                </div>
              )}

              <Field label="Name" value={form.name} onChange={(event) => edit({ name: event.target.value })} error={errors.name} hint="What drivers and staff call it, e.g. Lekki Hub." maxLength={100} autoComplete="off" />
              <Field label="Address shown to drivers" value={form.address} onChange={(event) => edit({ address: event.target.value })} error={errors.address} maxLength={255} autoComplete="off" />
            </div>
            <MapPreview form={form} />
          </div>
        </Section>

        <Section title="How close must drivers be?">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <Slider label="Allowed distance" stops={RADIUS_STOPS} value={radius} onChange={(next) => edit({ radius: String(next) })} valueText={(value) => `${value} metres`} />
              <div className="flex justify-between px-1 text-xs text-muted">
                <span>{metres(RADIUS_STOPS[0])}</span>
                <span>{metres(RADIUS_STOPS[RADIUS_STOPS.length - 1])}</span>
              </div>
            </div>
            <div className="w-28 shrink-0">
              <div className="relative">
                <input
                  aria-label="Allowed distance in metres"
                  inputMode="numeric"
                  value={form.radius}
                  onChange={(event) => edit({ radius: event.target.value.replace(/\D/g, "").slice(0, 4) })}
                  aria-invalid={errors.radius ? true : undefined}
                  className={`h-10 w-full rounded-lg border bg-surface pl-3 pr-8 text-right text-sm tabular-nums outline-none transition pointer-coarse:h-11 pointer-coarse:text-base focus:border-brand focus:ring-3 focus:ring-brand/20 ${errors.radius ? "border-danger" : "border-input"}`}
                />
                <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">m</span>
              </div>
            </div>
          </div>
          {errors.radius && <p role="alert" className="text-xs text-danger">{errors.radius}</p>}
        </Section>

        <Section title="What is it used for, and when?">
          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            {PHASES.map((phase) => (
              <PhaseSetup
                key={phase}
                phase={phase}
                value={form[phase]}
                followed={windowText(trimSeconds(settings[phase].start_time), trimSeconds(settings[phase].end_time))}
                followLabel={stateId ? "State times" : "Default times"}
                error={errors[`${phase}.window`]}
                onChange={(next) => edit({ [phase]: next })}
              />
            ))}
          </div>
          {errors.phases && <p role="alert" className="text-xs text-danger">{errors.phases}</p>}
        </Section>

        {failure && <Alert tone="error">{failure}</Alert>}
        <ModalActions>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="submit" loading={save.isPending} disabled={point !== null && !dirty}>{point ? "Save point" : "Add point"}</Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
