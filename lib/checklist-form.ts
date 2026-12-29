import type {
  AIProvider,
  ChecklistSettings,
  UpdateChecklistSettingsRequest,
  UpdatePhaseSettings,
} from "@/lib/api/checklists-groups";

/**
 * Form model for the checklist settings screen: string-typed inputs, plus the
 * logic that turns them into a minimal PATCH. That body must keep `null`
 * (reset the model) and drop only `undefined` (unchanged). Checklist points
 * are saved on their own; see lib/checklist-point-form.ts.
 */

export type Phase = "pick_up" | "drop_off";
export const PHASES: readonly Phase[] = ["pick_up", "drop_off"];
export const PHASE_LABEL: Record<Phase, string> = { pick_up: "Pick-up", drop_off: "Drop-off" };

export const PROVIDER_LABEL: Record<AIProvider, string> = {
  DEEPSEEK: "DeepSeek",
  GEMINI: "Google Gemini",
  OPENAI: "OpenAI",
};

export const AI_MODEL_OPTIONS: Record<AIProvider, readonly string[]> = {
  DEEPSEEK: ["deepseek-chat", "deepseek-reasoner"],
  GEMINI: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-pro", "gemini-1.5-flash"],
  OPENAI: ["gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini"],
};

export const MAX_GRACE = 180;

export interface PhaseForm {
  /** "HH:MM" */
  start: string;
  end: string;
}

export interface SettingsForm {
  pick_up: PhaseForm;
  drop_off: PhaseForm;
  grace: string;
  provider: AIProvider;
  model: string;
}

export type FormErrors = Record<string, string>;

/** The API returns "HH:MM:SS"; inputs and comparisons use "HH:MM". */
export const trimSeconds = (time: string) => time.slice(0, 5);

export function toForm(settings: ChecklistSettings): SettingsForm {
  return {
    pick_up: {
      start: trimSeconds(settings.pick_up.start_time),
      end: trimSeconds(settings.pick_up.end_time),
    },
    drop_off: {
      start: trimSeconds(settings.drop_off.start_time),
      end: trimSeconds(settings.drop_off.end_time),
    },
    grace: String(settings.grace_minutes),
    provider: settings.ai_provider,
    model: settings.ai_model ?? "",
  };
}

const isWholeNumber = (text: string) => /^\d+$/.test(text.trim());

/** What's wrong with a pair of "HH:MM" times, if anything. */
export function windowProblem(start: string, end: string): string | null {
  if (!start || !end) return "Set both an opening and a closing time.";
  if (end <= start) return "The window must close after it opens. Overnight windows aren't supported.";
  return null;
}

export function validate(form: SettingsForm): FormErrors {
  const errors: FormErrors = {};

  for (const phase of PHASES) {
    const problem = windowProblem(form[phase].start, form[phase].end);
    if (problem) errors[`${phase}.window`] = problem;
  }

  if (!isWholeNumber(form.grace) || Number(form.grace) > MAX_GRACE) {
    errors.grace = `Enter a whole number of minutes from 0 to ${MAX_GRACE}.`;
  }
  if (form.model.trim().length > 100) errors.model = "Model names can be at most 100 characters.";

  return errors;
}

/** Only what differs from the loaded settings. An empty object means "nothing to save". */
export function buildPatch(base: ChecklistSettings, form: SettingsForm): UpdateChecklistSettingsRequest {
  const patch: UpdateChecklistSettingsRequest = {};

  for (const phase of PHASES) {
    const before = base[phase];
    const after = form[phase];
    const change: UpdatePhaseSettings = {};

    if (after.start !== trimSeconds(before.start_time)) change.start_time = after.start;
    if (after.end !== trimSeconds(before.end_time)) change.end_time = after.end;

    if (Object.keys(change).length) patch[phase] = change;
  }

  if (isWholeNumber(form.grace) && Number(form.grace) !== base.grace_minutes) {
    patch.grace_minutes = Number(form.grace);
  }
  if (form.provider !== base.ai_provider) patch.ai_provider = form.provider;

  const model = form.model.trim() || null; // blank resets to the provider default
  if (model !== base.ai_model) patch.ai_model = model;

  return patch;
}

export const windowText = (start: string, end: string) => `${start}–${end}`;

/** Human-readable diff for the confirm dialog. */
export function describeChanges(base: ChecklistSettings, form: SettingsForm): string[] {
  const lines: string[] = [];

  for (const phase of PHASES) {
    const before = base[phase];
    const after = form[phase];
    const label = PHASE_LABEL[phase];

    const oldWindow = windowText(trimSeconds(before.start_time), trimSeconds(before.end_time));
    const newWindow = windowText(after.start, after.end);
    if (oldWindow !== newWindow) lines.push(`${label} window ${oldWindow} → ${newWindow} (WAT)`);
  }

  if (isWholeNumber(form.grace) && Number(form.grace) !== base.grace_minutes) {
    lines.push(`Grace period ${base.grace_minutes} → ${Number(form.grace)} minutes`);
  }
  if (form.provider !== base.ai_provider) {
    lines.push(`AI provider ${PROVIDER_LABEL[base.ai_provider]} → ${PROVIDER_LABEL[form.provider]}`);
  }
  const model = form.model.trim() || null;
  if (model !== base.ai_model) {
    lines.push(`AI model ${base.ai_model ?? "provider default"} → ${model ?? "provider default"}`);
  }

  return lines;
}

/** Non-blocking heads-ups about a change. `nowLagos` is "HH:MM" in Nigeria time. */
export function warningsFor(base: ChecklistSettings, form: SettingsForm, nowLagos: string): string[] {
  const warnings: string[] = [];

  for (const phase of PHASES) {
    const windowChanged =
      form[phase].start !== trimSeconds(base[phase].start_time) || form[phase].end !== trimSeconds(base[phase].end_time);
    if (windowChanged && form[phase].end && form[phase].end < nowLagos) {
      warnings.push(`This window has already ended today, so drivers won't be able to start today's ${PHASE_LABEL[phase].toLowerCase()} checklist.`);
    }
  }
  if (form.drop_off.start && form.pick_up.end && form.drop_off.start < form.pick_up.end) {
    warnings.push("The drop-off window starts before the pick-up window ends. The two overlap.");
  }
  return warnings;
}
