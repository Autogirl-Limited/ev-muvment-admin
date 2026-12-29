import type { ChecklistPoint, ChecklistPointInput, ChecklistSettings, PointPhase } from "@/lib/api/checklists-groups";
import { PHASES, trimSeconds, windowProblem, type FormErrors, type Phase } from "@/lib/checklist-form";

/** Form model for adding or editing one checklist point. */

export const MIN_RADIUS = 20;
export const MAX_RADIUS = 5000;
const DEFAULT_RADIUS = 200;

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

/** Fine steps for the small radii that are really used, coarse ones further out. */
export const RADIUS_STOPS: readonly number[] = [
  ...range(MIN_RADIUS, 190, 10),
  ...range(200, 475, 25),
  ...range(500, 950, 50),
  ...range(1000, MAX_RADIUS, 250),
];

export interface PointPhaseForm {
  enabled: boolean;
  /** `false` follows the state's (or global) times. */
  ownTime: boolean;
  start: string;
  end: string;
}

export interface PointForm {
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: string;
  pick_up: PointPhaseForm;
  drop_off: PointPhaseForm;
}

/** The times start from the ones being followed, so switching to own times is a small edit. */
function phaseToForm(settings: ChecklistSettings, phase: Phase, point: ChecklistPoint | null): PointPhaseForm {
  const own = point?.[phase].window ?? null;
  const times = own ?? settings[phase];
  return {
    enabled: point ? point[phase].enabled : true,
    ownTime: own !== null,
    start: trimSeconds(times.start_time),
    end: trimSeconds(times.end_time),
  };
}

export function pointToForm(settings: ChecklistSettings, point: ChecklistPoint | null): PointForm {
  return {
    name: point?.name ?? "",
    address: point?.address ?? "",
    latitude: point ? String(point.latitude) : "",
    longitude: point ? String(point.longitude) : "",
    radius: String(point?.radius_meters ?? DEFAULT_RADIUS),
    pick_up: phaseToForm(settings, "pick_up", point),
    drop_off: phaseToForm(settings, "drop_off", point),
  };
}

/** A finite number from an input, or null when blank/invalid. */
export function parseNumber(text: string): number | null {
  if (text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The pin, once both coordinates are usable. */
export function pinOf(form: PointForm): { latitude: number; longitude: number } | null {
  const latitude = parseNumber(form.latitude);
  const longitude = parseNumber(form.longitude);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function validatePoint(form: PointForm, others: readonly ChecklistPoint[]): FormErrors {
  const errors: FormErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = "Give this point a name.";
  else if (others.some((point) => point.name.toLowerCase() === name.toLowerCase())) errors.name = "Another point here already has this name.";

  if (!form.address.trim()) errors.address = "Add the address drivers will see.";

  if (!form.latitude.trim() && !form.longitude.trim()) errors.pin = "Search for the place, or enter its coordinates.";
  else if (!pinOf(form)) errors.pin = "Enter a latitude from -90 to 90 and a longitude from -180 to 180.";

  const radius = parseNumber(form.radius);
  if (radius === null || !Number.isInteger(radius) || radius < MIN_RADIUS || radius > MAX_RADIUS) {
    errors.radius = `Enter a whole number from ${MIN_RADIUS} to ${MAX_RADIUS.toLocaleString("en-NG")}.`;
  }

  for (const phase of PHASES) {
    const { enabled, ownTime, start, end } = form[phase];
    const problem = enabled && ownTime ? windowProblem(start, end) : null;
    if (problem) errors[`${phase}.window`] = problem;
  }
  if (!form.pick_up.enabled && !form.drop_off.enabled) errors.phases = "Turn on pick-up, drop-off or both.";
  return errors;
}

/** Only call with a form that passed `validatePoint`. */
export function toPointInput(form: PointForm): ChecklistPointInput {
  const phase = ({ enabled, ownTime, start, end }: PointPhaseForm): PointPhase => ({
    enabled,
    window: enabled && ownTime ? { start_time: start, end_time: end } : null,
  });
  return {
    name: form.name.trim(),
    address: form.address.trim(),
    latitude: Number(form.latitude),
    longitude: Number(form.longitude),
    radius_meters: Number(form.radius),
    pick_up: phase(form.pick_up),
    drop_off: phase(form.drop_off),
  };
}
