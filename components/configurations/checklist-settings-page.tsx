"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ChecklistPoints } from "@/components/configurations/checklist-points";
import { ConfigPageHeader, ErrorState, Icon } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Modal, ModalActions } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { TimeField } from "@/components/ui/time-field";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import type { AIProvider } from "@/lib/api/checklists-groups";
import { updateChecklistSettingsFor, type StateChecklistSettings } from "@/lib/api/states";
import {
  MAX_GRACE,
  PHASES,
  PHASE_LABEL,
  PROVIDER_LABEL,
  AI_MODEL_OPTIONS,
  buildPatch,
  describeChanges,
  toForm,
  validate,
  warningsFor,
  type FormErrors,
  type Phase,
  type PhaseForm,
  type SettingsForm,
} from "@/lib/checklist-form";
import { LAGOS, formatDateTime } from "@/lib/format";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { configQueries } from "@/lib/query/configuration";
import { queryKeys } from "@/lib/query/keys";
import { useStaffNames } from "@/lib/query/staff-names";
import { useCurrentUser } from "@/lib/query/user";

const PHASE_BLURB: Record<Phase, string> = {
  pick_up: "Collecting the vehicle in the morning",
  drop_off: "Handing it back in the evening",
};

const CUSTOM_MODEL = "__custom__";

const nowInLagos = () =>
  new Intl.DateTimeFormat("en-GB", { timeZone: LAGOS, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-border bg-surface p-4 shadow-card sm:p-5 ${className}`}>{children}</section>;
}

function PhaseTimes({ phase, form, error, onChange }: { phase: Phase; form: PhaseForm; error?: string; onChange: (next: PhaseForm) => void }) {
  const errorId = `standard-${phase}-error`;
  return (
    <fieldset className="min-w-0">
      <legend className="flex items-center gap-2 text-sm font-semibold">
        <Icon name={phase === "pick_up" ? "arrowUp" : "arrowDown"} className="size-4 text-brand" />
        {PHASE_LABEL[phase]}
      </legend>
      <p className="mt-0.5 text-xs text-muted">{PHASE_BLURB[phase]}</p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <TimeField label="Opens" value={form.start} onChange={(start) => onChange({ ...form, start })} invalid={Boolean(error)} describedBy={error ? errorId : undefined} />
        <TimeField label="Closes" value={form.end} onChange={(end) => onChange({ ...form, end })} invalid={Boolean(error)} describedBy={error ? errorId : undefined} />
      </div>
      {error && <p id={errorId} className="mt-1.5 text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

function ModelPicker({
  provider,
  value,
  inUse,
  error,
  onChange,
}: {
  provider: AIProvider;
  value: string;
  inUse: string;
  error?: string;
  onChange: (model: string) => void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const options = AI_MODEL_OPTIONS[provider];
  const trimmed = value.trim();
  const isCustom = customOpen || (trimmed !== "" && !options.includes(trimmed));
  const selected = isCustom ? CUSTOM_MODEL : trimmed;

  return (
    <div className="space-y-2">
      <Select
        label="Model"
        value={selected}
        onChange={(event) => {
          const next = event.target.value;
          setCustomOpen(next === CUSTOM_MODEL);
          if (next !== CUSTOM_MODEL) onChange(next);
        }}
        error={isCustom ? undefined : error}
        hint="Choose a common model, keep the provider default, or use a custom override."
        className="font-mono"
      >
        <option value="">Provider default ({inUse})</option>
        {options.map((model) => (
          <option key={model} value={model}>{model}</option>
        ))}
        <option value={CUSTOM_MODEL}>Custom model override...</option>
      </Select>

      {isCustom && (
        <Field
          label="Custom model override"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          error={error}
          placeholder={options[0]}
          hint="Use this when the exact model is not listed yet."
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
        />
      )}

      {trimmed !== "" && (
        <button type="button" onClick={() => { setCustomOpen(false); onChange(""); }} className="text-xs font-medium text-brand hover:underline pointer-coarse:py-2">
          Reset to provider default
        </button>
      )}
    </div>
  );
}

function StateTabs({
  stateId,
  states,
  onSelect,
}: {
  stateId: string | null;
  states: { id: string; name: string }[];
  onSelect: (id: string | null) => void;
}) {
  const tabs = [{ id: null, name: "Global default" }, ...states];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (tabs.findIndex((tab) => tab.id === stateId) + step + tabs.length) % tabs.length;
    onSelect(tabs[next].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  };

  return (
    <div role="tablist" aria-label="Which settings to edit" onKeyDown={onKeyDown} className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-1">
      {tabs.map((tab) => {
        const active = tab.id === stateId;
        return (
          <button
            key={tab.id ?? "global"}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand pointer-coarse:py-2.5 ${
              active ? "bg-brand text-brand-foreground" : "bg-subtle text-muted hover:text-foreground"
            }`}
          >
            {tab.name}
          </button>
        );
      })}
    </div>
  );
}

/** Same times, rules and AI choice? Points are saved separately, so they don't count. */
const sameForm = (a: StateChecklistSettings, b: StateChecklistSettings) => JSON.stringify(toForm(a)) === JSON.stringify(toForm(b));

/** Map an API failure back to form fields; anything left over is shown in the dialog. */
function mapServerErrors(error: unknown): FormErrors {
  const mapped: FormErrors = {};
  if (!(error instanceof ApiError)) return mapped;

  if (error.status === 400) {
    const phase: Phase | null = /pick-up/i.test(error.message) ? "pick_up" : /drop-off/i.test(error.message) ? "drop_off" : null;
    if (phase) mapped[`${phase}.window`] = error.message;
    return mapped;
  }
  if (error.status === 422) {
    for (const [path, issue] of Object.entries(error.fieldErrors)) {
      const nested = /^(pick_up|drop_off)\./.exec(path);
      if (nested) mapped[`${nested[1]}.window`] ??= issue;
      else if (path === "grace_minutes") mapped.grace = issue;
      else if (path === "ai_model") mapped.model = issue;
    }
  }
  return mapped;
}

export function ChecklistSettingsPage() {
  const user = useCurrentUser();
  const isAdmin = user.user_type === "ADMIN";
  const isStaff = isAdmin || user.user_type === "ACCOUNT_OFFICER" || user.user_type === "RELATIONSHIP_OFFICER";
  const queryClient = useQueryClient();
  const toast = useToast();
  const url = useUrlState();
  const stateId = url.get("state") || null;

  const states = useQuery({ ...configQueries.states({ page: 1, page_size: 100 }), enabled: isStaff });
  // No push channel for staff yet, so notice colleagues' edits by polling while the page is open.
  const globalSettings = useQuery({ ...configQueries.stateChecklistSettings(null), enabled: isStaff && stateId === null, refetchInterval: 45_000 });
  const stateSettings = useQuery({
    ...configQueries.stateChecklistSettings(stateId),
    enabled: isStaff && stateId !== null,
    refetchInterval: 45_000,
  });

  const settings = stateId === null ? globalSettings : stateSettings;
  const latest = settings.data;
  const activeState = stateId ? states.data?.items.find((item) => item.id === stateId) : null;
  const inherited = stateId !== null && latest?.state_id === null;

  const scopeName = stateId === null ? "the global default" : (activeState?.name ?? "this state");

  // `baseline` is the saved settings the form was built from; the form is the user's working copy.
  const [baseline, setBaseline] = useState<StateChecklistSettings | null>(null);
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [serverErrors, setServerErrors] = useState<FormErrors>({});
  const [confirming, setConfirming] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [now] = useState(nowInLagos);

  const patch = baseline && form ? buildPatch(baseline, form) : {};
  const dirty = Object.keys(patch).length > 0;

  // Reset the working form when the selected tab changes, so a state's settings never bleed into another's form.
  const [loadedFor, setLoadedFor] = useState<string | null>(stateId);
  if (loadedFor !== stateId) {
    setLoadedFor(stateId);
    setBaseline(null);
    setForm(null);
    setServerErrors({});
    setDialogError(null);
  }

  // Adopt the newest settings when there are no unsaved edits (first load, or a colleague saved),
  // or when only the points changed, which the form doesn't cover.
  if (latest && latest !== baseline && (!baseline || !dirty || sameForm(latest, baseline))) {
    setBaseline(latest);
    if (!baseline || !dirty) setForm(toForm(latest));
  }
  const changedElsewhere = dirty && latest && baseline && !sameForm(latest, baseline);

  /** The response is the source of truth, so put it in the cache; states that follow the global default refetch. */
  const adopt = (saved: StateChecklistSettings) => {
    queryClient.setQueryData(queryKeys.stateChecklistSettings(stateId), saved);
    queryClient.invalidateQueries({ queryKey: queryKeys.checklistSettings });
  };

  const nameOf = useStaffNames([baseline?.updated_by, latest?.updated_by], isAdmin);

  const save = useMutation({
    mutationFn: () => updateChecklistSettingsFor(stateId ?? undefined, patch),
    onSuccess: (saved) => {
      adopt(saved);
      setBaseline(saved);
      setForm(toForm(saved));
      setServerErrors({});
      setDialogError(null);
      setConfirming(false);
      toast.success(
        stateId === null
          ? "Checklist settings saved. Drivers see the change now."
          : `${scopeName}'s checklist settings saved. Its drivers see the change now.`,
      );
    },
    onError: (error) => {
      const mapped = mapServerErrors(error);
      if (Object.keys(mapped).length > 0) {
        setServerErrors(mapped);
        setConfirming(false);
        toast.error("Some settings need fixing. See the highlighted fields.");
      } else {
        setDialogError(error instanceof ApiError ? error.message : "Couldn't save the settings. Try again.");
      }
    },
  });

  if (!isStaff) return <AccessDenied />;

  const edit = (next: SettingsForm) => {
    setForm(next);
    setServerErrors({});
  };

  const selectState = (id: string | null) => url.set({ state: id ?? undefined });
  const tabs = states.data?.items ?? [];

  if (settings.isError && !latest) {
    return (
      <div>
        <ConfigPageHeader icon="clipboard" title="Checklist settings" />
        <div className="mb-5"><StateTabs stateId={stateId} states={tabs} onSelect={selectState} /></div>
        <div className="rounded-2xl border border-border bg-surface shadow-card">
          <ErrorState message={settings.error.message} onRetry={() => settings.refetch()} />
        </div>
      </div>
    );
  }

  if (!baseline || !form) {
    return (
      <div>
        <ConfigPageHeader icon="clipboard" title="Checklist settings" description="When and where drivers do their daily checklists." />
        <div className="mb-5"><StateTabs stateId={stateId} states={tabs} onSelect={selectState} /></div>
        <div role="status" aria-label="Loading" className="animate-pulse space-y-5">
          <div className="h-24 rounded-2xl bg-subtle" />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="h-96 rounded-2xl bg-subtle" />
            <div className="h-96 rounded-2xl bg-subtle" />
          </div>
        </div>
      </div>
    );
  }

  const errors: FormErrors = { ...validate(form), ...serverErrors };
  const hasErrors = Object.keys(errors).length > 0;
  const changes = describeChanges(baseline, form);
  const warnings = warningsFor(baseline, form, now);
  const updatedBy = baseline.updated_by ? (nameOf(baseline.updated_by) ?? "a staff member") : null;
  const changedBy = latest?.updated_by ? (nameOf(latest.updated_by) ?? "someone else") : "someone else";
  const providerChanged = form.provider !== baseline.ai_provider;

  const { points } = baseline;
  const following = (phase: Phase) => points.filter((point) => point[phase].enabled && !point[phase].window).length;
  const anyOwnTimes = PHASES.some((phase) => points.some((point) => point[phase].enabled && point[phase].window));

  return (
    <div className="pb-24">
      <ConfigPageHeader
        icon="clipboard"
        title="Checklist settings"
        description="Where drivers do their daily pick-up and drop-off checklists, when they can start, and which AI reads the photos."
      />

      <div className="mb-5"><StateTabs stateId={stateId} states={tabs} onSelect={selectState} /></div>

      <div className="space-y-5">
        <p className="text-sm text-muted">
          {stateId === null ? (
            "Used by every state that has no settings of its own, and by vehicles with no state."
          ) : inherited ? (
            <>
              <strong className="font-semibold text-foreground">{scopeName} follows the global default.</strong> Changing anything here gives it its own settings.
            </>
          ) : (
            <>
              <strong className="font-semibold text-foreground">{scopeName} has its own settings.</strong> Changes to the global default don&apos;t affect it.
            </>
          )}{" "}
          Last changed {formatDateTime(baseline.updated_at)}{updatedBy ? ` by ${updatedBy}` : ""}.
        </p>
        {changedElsewhere && (
          <div role="status" className="flex flex-col gap-3 rounded-xl border border-border bg-subtle p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p>
              <strong className="font-semibold">Settings changed by {changedBy}</strong> while you were editing. Your edits are still here.
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                if (!latest) return;
                setBaseline(latest);
                setForm(toForm(latest));
                setServerErrors({});
              }}
            >
              <Icon name="refresh" className="size-4" />
              Discard mine and reload
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-5">
            <Card className="space-y-5">
              <div>
                <h2 className="text-base font-semibold">{stateId === null ? "Default times" : "State times"}</h2>
                <p className="mt-0.5 text-sm text-muted">
                  Every point follows these unless it has its own times. Nigeria time, 24-hour clock.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {PHASES.map((phase) => (
                  <PhaseTimes key={phase} phase={phase} form={form[phase]} error={errors[`${phase}.window`]} onChange={(next) => edit({ ...form, [phase]: next })} />
                ))}
              </div>
            </Card>

            <ChecklistPoints key={stateId ?? "global"} settings={baseline} stateId={stateId} scopeName={scopeName} inherited={inherited} onSaved={adopt} />
          </div>

          <aside className="space-y-5">
            <Card className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Finishing late</h2>
                <p className="mt-0.5 text-sm text-muted">Extra time to finish a checklist that was started before closing.</p>
              </div>
              <Field
                label="Grace period"
                inputMode="numeric"
                value={form.grace}
                onChange={(event) => edit({ ...form, grace: event.target.value.replace(/[^\d]/g, "").slice(0, 3) })}
                error={errors.grace}
                hint={`0 to ${MAX_GRACE} minutes.`}
                trailing={<span className="pr-2 text-xs text-muted">min</span>}
              />
            </Card>

            <Card className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">AI photo analysis</h2>
                <p className="mt-0.5 text-sm text-muted">Choose the provider and model used for new checklist photo reviews.</p>
              </div>
              <Select
                label="Provider"
                value={form.provider}
                onChange={(event) => edit({ ...form, provider: event.target.value as AIProvider, model: "" })}
              >
                {(Object.keys(PROVIDER_LABEL) as AIProvider[]).map((provider) => (
                  <option key={provider} value={provider}>{PROVIDER_LABEL[provider]}</option>
                ))}
              </Select>
              <ModelPicker
                key={form.provider}
                provider={form.provider}
                value={form.model}
                inUse={providerChanged ? AI_MODEL_OPTIONS[form.provider][0] : baseline.ai_model_in_use}
                error={errors.model}
                onChange={(model) => edit({ ...form, model })}
              />
              {providerChanged && (
                <Alert tone="info">
                  The provider must be set up on the server. If it isn&apos;t, new photo analyses will fail. After switching, re-run a recent checklist to check it works.
                </Alert>
              )}
            </Card>
          </aside>
        </div>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-20 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:left-64">
          <div className="mx-auto flex max-w-3xl animate-pop-in flex-col gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-card sm:flex-row sm:items-center sm:justify-between sm:pl-5">
            <p className="text-sm">
              <strong className="font-semibold">Unsaved changes</strong>
              <span className="text-muted"> · {changes.length} {changes.length === 1 ? "setting" : "settings"}</span>
              {hasErrors && <span className="block text-xs text-danger sm:inline sm:pl-2">Fix the highlighted fields to save.</span>}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button variant="secondary" onClick={() => { setForm(toForm(baseline)); setServerErrors({}); }}>Discard</Button>
              <Button onClick={() => { setDialogError(null); setConfirming(true); }} disabled={hasErrors}>Review &amp; save</Button>
            </div>
          </div>
        </div>
      )}

      <Modal open={confirming} onClose={() => !save.isPending && setConfirming(false)} title="Review your changes" size="lg">
        <ul className="space-y-2">
          {changes.map((line) => (
            <li key={line} className="flex items-start gap-2.5 rounded-lg bg-subtle/60 px-3 py-2.5 text-sm">
              <Icon name="check" className="mt-0.5 size-4 shrink-0 text-brand" />
              <span className="min-w-0 break-words">{line}</span>
            </li>
          ))}
        </ul>
        {warnings.map((warning) => <Alert key={warning} tone="error">{warning}</Alert>)}
        <p className="text-sm text-muted">
          {anyOwnTimes && (patch.pick_up || patch.drop_off)
            ? `New times apply to the points that follow them (${PHASES.filter((phase) => patch[phase]).map((phase) => `${following(phase)} for ${PHASE_LABEL[phase].toLowerCase()}`).join(", ")}). Points with their own times don't change. `
            : ""}
          Checklists already started keep their old times. Drivers are notified live.
        </p>
        {dialogError && <Alert tone="error">{dialogError}</Alert>}
        <ModalActions>
          <Button variant="secondary" onClick={() => setConfirming(false)} disabled={save.isPending}>Keep editing</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>Save changes</Button>
        </ModalActions>
      </Modal>
    </div>
  );
}
