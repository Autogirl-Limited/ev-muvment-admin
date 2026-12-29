"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";

interface SliderProps {
  label: string;
  /** The values the slider can land on, smallest first. They don't have to be evenly spaced. */
  stops: readonly number[];
  value: number;
  onChange: (value: number) => void;
  /** How a value is read out, e.g. "200 metres". */
  valueText: (value: number) => string;
}

function nearestIndex(stops: readonly number[], value: number) {
  let best = 0;
  stops.forEach((stop, index) => {
    if (Math.abs(stop - value) < Math.abs(stops[best] - value)) best = index;
  });
  return best;
}

/** Drag, tap the track, or use the arrow keys. */
export function Slider({ label, stops, value, onChange, valueText }: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  const last = stops.length - 1;
  const index = nearestIndex(stops, value);
  const percent = (index / last) * 100;

  const go = (next: number) => {
    const stop = stops[Math.min(last, Math.max(0, next))];
    if (stop !== value) onChange(stop);
  };

  const follow = (event: PointerEvent) => {
    const rect = track.current?.getBoundingClientRect();
    if (rect) go(Math.round(((event.clientX - rect.left) / rect.width) * last));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      PageUp: index + 5,
      PageDown: index - 5,
      Home: 0,
      End: last,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    go(moves[event.key]);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={stops[0]}
      aria-valuemax={stops[last]}
      aria-valuenow={value}
      aria-valuetext={valueText(value)}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        follow(event);
      }}
      onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && follow(event)}
      className="group flex h-8 cursor-pointer touch-none items-center px-2.5 outline-none pointer-coarse:h-11"
    >
      <div ref={track} className="relative h-1.5 w-full rounded-full bg-border">
        <div className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${percent}%` }} />
        <div
          className="absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand bg-surface shadow transition-shadow group-hover:ring-4 group-hover:ring-brand/15 group-focus-visible:ring-4 group-focus-visible:ring-brand/30"
          style={{ left: `${percent}%` }}
        />
      </div>
    </div>
  );
}
