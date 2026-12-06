"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { LAGOS } from "@/lib/format";

export function lagosToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LAGOS }).format(new Date());
}

export function addDays(dateText: string, days: number) {
  const [year, month, day] = dateText.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days, 12));
  return date.toISOString().slice(0, 10);
}

function monthStart(dateText: string) {
  return `${dateText.slice(0, 8)}01`;
}

function monthLabel(month: string) {
  const [year, value] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, value - 1, 1)));
}

function daysInMonth(month: string) {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

function weekdayOffset(month: string) {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1, 1)).getUTCDay();
}

function shiftMonth(month: string, delta: number) {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, value - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

export function dateLabel(date: string) {
  if (!date) return "";
  return new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function rangeLabel(from: string, to: string) {
  if (!from && !to) return "All time";
  if (from && to && from === to) return dateLabel(from);
  if (from && to && from.slice(0, 4) === to.slice(0, 4)) {
    // Same year: say it once, or not at all when it is this year ("1 Nov to 30 Nov").
    const dayMonth = (date: string) =>
      new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
    return to.slice(0, 4) === lagosToday().slice(0, 4) ? `${dayMonth(from)} to ${dayMonth(to)}` : `${dayMonth(from)} to ${dateLabel(to)}`;
  }
  if (from && to) return `${dateLabel(from)} to ${dateLabel(to)}`;
  if (from) return `From ${dateLabel(from)}`;
  return `Until ${dateLabel(to)}`;
}

export type DatePreset = "today" | "yesterday" | "7" | "week" | "lastWeek" | "month" | "lastMonth" | "year" | "all";

export const PRESET_LABELS: Record<DatePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  "7": "Last 7 days",
  week: "This week",
  lastWeek: "Last week",
  month: "This month",
  lastMonth: "Last month",
  year: "This year",
  all: "All time",
};

const DEFAULT_PRESETS: DatePreset[] = ["today", "yesterday", "7", "month", "all"];

/** Monday of the week `dateText` falls in. */
export function mondayOf(dateText: string) {
  const [year, month, day] = dateText.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay(); // 0 = Sunday
  return addDays(dateText, -((weekday + 6) % 7));
}

export function monthEnd(dateText: string) {
  return addDays(`${shiftMonth(dateText.slice(0, 7), 1)}-01`, -1);
}

/** The dates a preset stands for, as of `today` (Lagos). "This …" presets end today. */
export function presetRange(preset: DatePreset, today = lagosToday()): { from: string; to: string } {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case "7":
      return { from: addDays(today, -6), to: today };
    case "week":
      return { from: mondayOf(today), to: today };
    case "lastWeek": {
      const from = addDays(mondayOf(today), -7);
      return { from, to: addDays(from, 6) };
    }
    case "month":
      return { from: monthStart(today), to: today };
    case "lastMonth": {
      const from = `${shiftMonth(today.slice(0, 7), -1)}-01`;
      return { from, to: monthEnd(from) };
    }
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { from: "", to: "" };
  }
}

/** The first of `presets` whose dates are exactly `from`..`to`, if any. */
export function matchPreset(from: string, to: string, presets: DatePreset[], today = lagosToday()) {
  return presets.find((preset) => {
    const range = presetRange(preset, today);
    return range.from === from && range.to === to;
  });
}

function spanDays(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

interface DateRangePickerProps {
  from: string;
  to: string;
  onApply: (range: { from: string; to: string }) => void;
  align?: "start" | "end";
  className?: string;
  /** Single-line, input-height trigger for filter bars. */
  compact?: boolean;
  /** Offer the "All time" (no bounds) range. Turn off when the API needs dates. */
  allowAll?: boolean;
  /** Quick ranges to offer, in order. Defaults to today, yesterday, last 7 days, this month, all time. */
  presets?: DatePreset[];
  /** Days after this (YYYY-MM-DD) can't be picked, e.g. today for reports. */
  maxDate?: string;
  /** Longest range that can be applied, in days. */
  maxDays?: number;
  /** Replaces the small "Date range" caption above the dates, e.g. "This month". */
  title?: string;
}

export function DateRangePicker({
  from,
  to,
  onApply,
  align = "start",
  className = "",
  compact = false,
  allowAll = true,
  presets: presetIds = DEFAULT_PRESETS,
  maxDate,
  maxDays,
  title,
}: DateRangePickerProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [month, setMonth] = useState((from || lagosToday()).slice(0, 7));
  const days = Array.from({ length: daysInMonth(month) }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  const offset = weekdayOffset(month);
  const today = lagosToday();

  const pick = (day: string) => {
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(day);
      setDraftTo("");
    } else if (day < draftFrom) {
      setDraftFrom(day);
      setDraftTo(draftFrom);
    } else {
      setDraftTo(day);
    }
  };

  const setPreset = (preset: DatePreset) => {
    const range = presetRange(preset, today);
    setDraftFrom(range.from);
    setDraftTo(range.to);
    if (range.from) setMonth(range.from.slice(0, 7));
  };

  const apply = () => {
    onApply({ from: draftFrom, to: draftTo || draftFrom });
    setOpen(false);
  };
  const presets = presetIds.filter((id) => allowAll || id !== "all");
  const tooLong = Boolean(maxDays && draftFrom && spanDays(draftFrom, draftTo || draftFrom) > maxDays);
  const canApply = (allowAll || Boolean(draftFrom)) && !tooLong;

  // The panel is `fixed` so no page, card or dialog can clip it. Phones get a
  // bottom sheet (CSS); wider screens get a popover kept inside the window,
  // opening upwards when there's more room above.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const panel = panelRef.current;
      const trigger = triggerRef.current;
      if (!panel || !trigger) return;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = window.innerHeight;
      if (viewportWidth < 640) {
        panel.style.cssText = "";
        return;
      }
      const margin = 12;
      const gap = 8;
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(672, viewportWidth - margin * 2);
      const left = Math.max(margin, Math.min(align === "end" ? rect.right - width : rect.left, viewportWidth - width - margin));
      const natural = panel.scrollHeight;
      const below = viewportHeight - rect.bottom - gap - margin;
      const above = rect.top - gap - margin;
      const upwards = natural > below && above > below;
      const room = Math.max(240, upwards ? above : below);
      const top = upwards ? Math.max(margin, rect.top - gap - Math.min(natural, room)) : rect.bottom + gap;
      Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, maxHeight: `${room}px`, visibility: "visible" });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={popoverRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setDraftFrom(from);
          setDraftTo(to);
          setMonth((from || lagosToday()).slice(0, 7));
          setOpen((value) => !value);
        }}
        className={`group flex w-full items-center justify-between gap-3 border border-border bg-surface text-left text-sm transition hover:border-brand/50 hover:bg-subtle focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand/20 ${
          compact ? "h-10 rounded-lg px-3 pointer-coarse:h-11 pointer-coarse:text-base" : "h-12 rounded-xl px-3 shadow-card pointer-coarse:text-base"
        } ${open ? "border-brand ring-3 ring-brand/20" : ""}`}
      >
        {compact ? (
          <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2v4M16 2v4M4 10h16" />
            <rect x="4" y="4" width="16" height="18" rx="2" />
          </svg>
        ) : (
          <span aria-hidden className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand min-[400px]:flex">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2v4M16 2v4M4 10h16" />
              <rect x="4" y="4" width="16" height="18" rx="2" />
            </svg>
          </span>
        )}
        <span className="min-w-0 flex-1">
          {!compact && <span className="block truncate text-[0.7rem] font-semibold uppercase tracking-wide text-muted">{title ?? "Date range"}</span>}
          <span className={`block truncate ${compact ? "font-medium" : "font-semibold"}`}>
            {compact && <span className="sr-only">Date range: </span>}
            {rangeLabel(from, to)}
          </span>
        </span>
        <span aria-hidden className={`flex shrink-0 items-center justify-center text-muted transition group-hover:text-foreground ${compact ? "" : "size-8 rounded-lg group-hover:bg-surface"}`}>
          <svg viewBox="0 0 24 24" className={`size-4 transition ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open && (
        <>
        <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-50 animate-fade-in bg-black/50 sm:hidden" />
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Choose date range"
          className="fixed inset-x-0 bottom-0 z-[51] max-h-[88dvh] animate-pop-in overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-surface pb-[env(safe-area-inset-bottom)] shadow-card sm:invisible sm:bottom-auto sm:right-auto sm:rounded-xl sm:pb-0"
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-10 rounded-full bg-border sm:hidden" />
          <div className="grid gap-0 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="border-b border-border bg-subtle/50 p-3 sm:border-b-0 sm:border-r">
              <p className="px-1 text-xs font-semibold uppercase text-muted">Quick ranges</p>
              <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-1">
                {presets.map((id) => {
                  const range = presetRange(id, today);
                  const active = range.from === draftFrom && range.to === (draftTo || draftFrom);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPreset(id)}
                      className={`rounded-lg px-3 py-2 text-left text-sm font-medium transition ${active ? "bg-surface text-brand shadow-card" : "hover:bg-surface"}`}
                    >
                      {PRESET_LABELS[id]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-3">
              <div className="flex items-center justify-between gap-3">
                <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-foreground" aria-label="Previous month">
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                </button>
                <p className="font-semibold">{monthLabel(month)}</p>
                <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-foreground" aria-label="Next month">
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                </button>
              </div>

              <div className="mt-3 grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className="mt-1 grid grid-cols-7 gap-1">
                {Array.from({ length: offset }).map((_, index) => <span key={`blank-${index}`} />)}
                {days.map((day) => {
                  const selected = day === draftFrom || day === draftTo;
                  const ranged = draftFrom && draftTo && day > draftFrom && day < draftTo;
                  const blocked = Boolean(maxDate && day > maxDate);
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={blocked}
                      aria-pressed={selected}
                      aria-label={dateLabel(day)}
                      onClick={() => pick(day)}
                      className={`h-9 rounded-lg text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-30 ${
                        selected
                          ? "bg-brand text-brand-foreground"
                          : ranged
                            ? "bg-brand-soft text-brand"
                            : day === today
                              ? "bg-subtle text-foreground"
                              : "hover:bg-subtle"
                      }`}
                    >
                      {Number(day.slice(-2))}
                    </button>
                  );
                })}
              </div>

              <div className="sticky bottom-0 -mx-3 -mb-3 mt-4 flex flex-col gap-3 border-t border-border bg-surface px-3 pb-3 pt-3 sm:static sm:mx-0 sm:mb-0 sm:flex-row sm:items-center sm:justify-between sm:px-0 sm:pb-0">
                <p className={`text-xs ${tooLong ? "text-danger" : "text-muted"}`}>
                  {tooLong ? `Pick ${maxDays} days or fewer` : rangeLabel(draftFrom, draftTo)}
                </p>
                <div className="grid grid-cols-2 gap-2 sm:flex">
                  <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button onClick={apply} disabled={!canApply}>Apply</Button>
                </div>
              </div>
            </div>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
