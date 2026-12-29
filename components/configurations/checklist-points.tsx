"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { ChecklistPointEditor } from "@/components/configurations/checklist-point-editor";
import { EmptyState, Icon, IconButton, SearchInput } from "@/components/dashboard/screen-kit";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import type { ChecklistPoint } from "@/lib/api/checklists-groups";
import { deleteChecklistPoint, updateChecklistSettingsFor, type StateChecklistSettings } from "@/lib/api/states";
import { PHASES, PHASE_LABEL, trimSeconds, windowText, type Phase } from "@/lib/checklist-form";

/** Past this many points, a search box earns its place. */
const SEARCH_FROM = 7;

function PhaseTimes({ phase, point, settings }: { phase: Phase; point: ChecklistPoint; settings: StateChecklistSettings }) {
  const { enabled, window } = point[phase];
  const times = window ?? settings[phase];
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{PHASE_LABEL[phase]}</dt>
      <dd className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {enabled ? (
          <>
            <span className="font-medium tabular-nums">{windowText(trimSeconds(times.start_time), trimSeconds(times.end_time))}</span>
            {window && <Badge tone="brand">Own times</Badge>}
          </>
        ) : (
          <span className="text-muted">Not used</span>
        )}
      </dd>
    </div>
  );
}

interface ChecklistPointsProps {
  settings: StateChecklistSettings;
  /** `null` = the global default. */
  stateId: string | null;
  scopeName: string;
  /** A state that has no settings of its own shows the global points, which can't be edited from here. */
  inherited: boolean;
  onSaved: (settings: StateChecklistSettings) => void;
}

export function ChecklistPoints({ settings, stateId, scopeName, inherited, onSaved }: ChecklistPointsProps) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<ChecklistPoint | "new" | null>(null);
  const [search, setSearch] = useState("");

  const { points } = settings;
  const term = search.trim().toLowerCase();
  const shown = term ? points.filter((point) => `${point.name} ${point.address}`.toLowerCase().includes(term)) : points;
  const uncovered = PHASES.filter((phase) => !points.some((point) => point[phase].enabled));

  const customise = useMutation({
    mutationFn: () => updateChecklistSettingsFor(stateId ?? undefined, {}),
    onSuccess: (saved) => {
      onSaved(saved);
      toast.success(`${scopeName} now has its own points and times. You can edit them.`);
    },
    onError: (error) => toast.error(error.message),
  });

  const remove = (point: ChecklistPoint) => {
    const opened = PHASES.filter((phase) => point[phase].enabled && !points.some((other) => other.id !== point.id && other[phase].enabled));
    confirm({
      title: `Remove ${point.name}?`,
      confirmLabel: "Remove point",
      errorFallback: "Couldn't remove this point. Please try again.",
      body: (
        <>
          <p>Drivers won&apos;t be able to start new checklists here. Checklists already started aren&apos;t affected.</p>
          {opened.length > 0 && (
            <Alert tone="error">
              This is the last point for {opened.map((phase) => PHASE_LABEL[phase].toLowerCase()).join(" and ")}. Without it, drivers can do that checklist from anywhere.
            </Alert>
          )}
        </>
      ),
      action: async () => {
        onSaved(await deleteChecklistPoint(point.id));
        toast.success(`${point.name} removed.`);
      },
    });
  };

  const addButton = (
    <Button onClick={() => setEditing("new")}>
      <Icon name="plus" className="size-4" />
      Add point
    </Button>
  );

  return (
    <section aria-labelledby="points-title" className="rounded-lg border border-border bg-surface shadow-card">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h2 id="points-title" className="text-base font-semibold">
            Checklist points{points.length > 0 && <span className="ml-1.5 font-normal text-muted">{points.length}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-muted">Drivers can use whichever point is nearest and open.</p>
        </div>
        {points.length > 0 && !inherited && addButton}
      </div>

      {inherited && points.length > 0 && (
        <div className="mx-4 mb-4 flex flex-col gap-3 rounded-lg bg-subtle/60 p-3.5 text-sm sm:mx-5 sm:mb-5 sm:flex-row sm:items-center sm:justify-between">
          <p>These are the global default points. To change them for {scopeName} only, give it its own copy.</p>
          <Button variant="secondary" onClick={() => customise.mutate()} loading={customise.isPending} className="shrink-0">Customise for {scopeName}</Button>
        </div>
      )}

      {points.length > 0 && uncovered.length > 0 && (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <Alert tone="info">
            <strong className="font-semibold">{uncovered.map((phase) => PHASE_LABEL[phase]).join(" and ")} can be done from anywhere</strong>, because no point is used for it.
          </Alert>
        </div>
      )}

      {points.length >= SEARCH_FROM && (
        <div className="px-4 pb-4 sm:max-w-sm sm:px-5">
          <SearchInput value={search} onChange={setSearch} placeholder="Find a point" label="Find a point" />
        </div>
      )}

      {points.length === 0 ? (
        <div className="border-t border-border">
          <EmptyState icon="mapPin" title="No points yet" action={addButton}>
            Drivers can do their checklists from anywhere. Add a point to make them come to a place first.
          </EmptyState>
        </div>
      ) : shown.length === 0 ? (
        <p className="border-t border-border px-5 py-8 text-center text-sm text-muted">No point matches &ldquo;{search.trim()}&rdquo;.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {shown.map((point) => (
            <li key={point.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 p-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)_5rem]">
              <div className="flex min-w-0 items-start gap-3">
                <Icon name="mapPin" className="mt-0.5 size-5 shrink-0 text-brand" />
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-semibold">{point.name}</h3>
                  <p className="mt-0.5 break-words text-sm text-muted">{point.address}</p>
                  <p className="mt-0.5 text-xs text-muted">Within {point.radius_meters.toLocaleString("en-NG")} m</p>
                </div>
              </div>
              <dl className="col-span-2 row-start-2 grid grid-cols-2 gap-4 pl-8 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:pl-0">
                {PHASES.map((phase) => <PhaseTimes key={phase} phase={phase} point={point} settings={settings} />)}
              </dl>
              <div className="col-start-2 row-start-1 flex justify-end self-start lg:col-start-3 lg:self-center">
                {!inherited && (
                  <>
                    <IconButton label={`Edit ${point.name}`} icon="pencil" onClick={() => setEditing(point)} />
                    <IconButton label={`Remove ${point.name}`} icon="trash" tone="danger" onClick={() => remove(point)} />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <ChecklistPointEditor
          point={editing === "new" ? null : editing}
          settings={settings}
          stateId={stateId}
          scopeName={scopeName}
          onClose={() => setEditing(null)}
          onSaved={(saved, name) => {
            onSaved(saved);
            toast.success(editing === "new" ? `${name} added.` : `${name} saved.`);
            setEditing(null);
          }}
        />
      )}
      {dialog}
    </section>
  );
}
