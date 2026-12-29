"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { useAnchoredPopover } from "@/lib/hooks/use-anchored-popover";
import { parseTime, shiftTime } from "@/lib/time-input";

interface TimeFieldProps {
  label: string;
  /** "HH:MM" on the 24-hour clock, or "" when not set. */
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  /** Id of the text that explains the error. */
  describedBy?: string;
}

const pad = (value: number) => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour));
const MINUTES = Array.from({ length: 12 }, (_, step) => pad(step * 5));

function Column({ title, options, selected, onPick }: { title: string; options: string[]; selected?: string; onPick: (value: string) => void }) {
  const list = useRef<HTMLDivElement>(null);

  // Start with the current value in the middle of the list.
  useEffect(() => {
    const active = list.current?.querySelector<HTMLElement>("[data-selected]");
    if (list.current && active) list.current.scrollTop = active.offsetTop - list.current.clientHeight / 2 + active.clientHeight / 2;
  }, []);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <p className="pb-1 text-center text-xs text-muted">{title}</p>
      <div ref={list} className="no-scrollbar relative h-52 space-y-0.5 overflow-y-auto overscroll-contain">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            tabIndex={-1}
            data-selected={option === selected || undefined}
            // Keep focus in the text box, so typing still works.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(option)}
            className={`block h-9 w-full rounded-lg text-sm tabular-nums transition pointer-coarse:h-11 pointer-coarse:text-base ${
              option === selected ? "bg-brand font-semibold text-brand-foreground" : "hover:bg-subtle"
            }`}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Time box for the 24-hour clock: type it ("630", "6:30pm"), nudge it with the
 * up and down arrows, or pick from the hour and minute lists.
 */
export function TimeField({ label, value, onChange, invalid = false, describedBy }: TimeFieldProps) {
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** What's being typed; null while the box just shows `value`. */
  const [draft, setDraft] = useState<string | null>(null);
  useAnchoredPopover({ open, onClose: () => setOpen(false), anchorRef: boxRef, panelRef, matchWidth: false });

  const [hour, minute] = value ? value.split(":") : [undefined, undefined];
  const minutes = minute && !MINUTES.includes(minute) ? [...MINUTES, minute].sort() : MINUTES;

  const commitDraft = () => {
    if (draft === null) return;
    const parsed = parseTime(draft);
    if (parsed && parsed !== value) onChange(parsed);
    setDraft(null);
  };

  const pick = (next: string) => {
    setDraft(null);
    onChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const from = (draft !== null && parseTime(draft)) || value || "06:00";
      pick(shiftTime(from, event.key === "ArrowUp" ? 5 : -5));
    } else if (event.key === "Enter") {
      event.preventDefault();
      commitDraft();
      setOpen(false);
    } else if (event.key === "Escape" && open) {
      // Don't also close a surrounding dialog.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div
        ref={boxRef}
        className={`flex h-10 items-center rounded-lg border bg-surface transition pointer-coarse:h-11 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20 ${
          invalid ? "border-danger" : "border-input hover:border-brand/50"
        }`}
      >
        <input
          ref={inputRef}
          id={id}
          value={draft ?? value}
          onChange={(event) => setDraft(event.target.value.slice(0, 8))}
          onClick={() => setOpen(true)}
          onFocus={(event) => event.target.select()}
          onBlur={() => {
            commitDraft();
            setOpen(false);
          }}
          onKeyDown={onKeyDown}
          placeholder="00:00"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="h-full w-full min-w-0 rounded-lg bg-transparent pl-3 text-sm tabular-nums outline-none placeholder:text-muted/60 pointer-coarse:text-base"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Pick a time for ${label.toLowerCase()}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            setOpen((current) => !current);
          }}
          className="flex h-full w-10 shrink-0 items-center justify-center text-muted transition hover:text-foreground"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </button>
      </div>

      {open && (
        <div
          ref={panelRef}
          popover="manual"
          role="group"
          aria-label={`${label} time`}
          style={{ position: "fixed", inset: "auto", margin: 0 }}
          className="w-44 rounded-xl border border-border bg-surface p-2 text-foreground shadow-card"
        >
          <div className="flex gap-2">
            <Column title="Hour" options={HOURS} selected={hour} onPick={(next) => pick(`${next}:${minute ?? "00"}`)} />
            <Column
              title="Minute"
              options={minutes}
              selected={minute}
              onPick={(next) => {
                pick(`${hour ?? "06"}:${next}`);
                setOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
