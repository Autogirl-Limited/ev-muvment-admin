"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { Icon } from "@/components/dashboard/screen-kit";
import { useAnchoredPopover } from "@/lib/hooks/use-anchored-popover";
import { useDebounced } from "@/lib/hooks/use-debounced";

interface Suggestion {
  place_id: string;
  display_name: string;
  main_text: string;
  secondary_text: string;
}

export interface Place {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

const MIN_LENGTH = 3;

async function suggest(text: string, signal: AbortSignal): Promise<Suggestion[]> {
  const response = await fetch(`/api/maps/places?input=${encodeURIComponent(text)}`, { signal });
  if (!response.ok) throw new Error("Place search failed");
  return ((await response.json()) as { results: Suggestion[] }).results;
}

async function details(suggestion: Suggestion): Promise<Place> {
  const response = await fetch(`/api/maps/places?placeId=${encodeURIComponent(suggestion.place_id)}`);
  if (!response.ok) throw new Error("Place details failed");
  const { result } = (await response.json()) as { result: { address: string; latitude: number; longitude: number } };
  return {
    name: suggestion.main_text,
    address: result.address || suggestion.display_name,
    latitude: result.latitude,
    longitude: result.longitude,
  };
}

/** Google place search that suggests as you type. */
export function PlaceSearch({ onChoose }: { onChoose: (place: Place) => void }) {
  const id = useId();
  const listId = `${id}-list`;
  const boxRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loadingPlace, setLoadingPlace] = useState(false);
  const [failed, setFailed] = useState(false);

  const query = useDebounced(text.trim(), 300);
  const search = useQuery({
    queryKey: ["places", query],
    queryFn: ({ signal }) => suggest(query, signal),
    enabled: query.length >= MIN_LENGTH,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const ready = text.trim().length >= MIN_LENGTH;
  const results = ready && query === text.trim() ? (search.data ?? []) : [];
  const busy = loadingPlace || (ready && (search.isFetching || query !== text.trim()));
  const showPanel = open && ready;
  useAnchoredPopover({ open: showPanel, onClose: () => setOpen(false), anchorRef: boxRef, panelRef, matchWidth: true });

  const choose = async (suggestion: Suggestion) => {
    setOpen(false);
    setLoadingPlace(true);
    setFailed(false);
    try {
      onChoose(await details(suggestion));
      setText("");
    } catch {
      setFailed(true);
    } finally {
      setLoadingPlace(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (results.length) setActive((active + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (showPanel && results[active]) choose(results[active]);
    } else if (event.key === "Escape" && showPanel) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">Find the place</label>
      <div ref={boxRef} className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          id={id}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && results[active] ? `${id}-${active}` : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value.slice(0, 200));
            setActive(0);
            setFailed(false);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder="Search an address or landmark"
          autoComplete="off"
          className="h-10 w-full rounded-lg border border-input bg-surface pl-9 pr-10 text-sm outline-none transition placeholder:text-muted/60 pointer-coarse:h-11 pointer-coarse:text-base focus:border-brand focus:ring-3 focus:ring-brand/20"
        />
        {busy && <span aria-hidden className="absolute right-3 top-1/2 -mt-2 size-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />}
      </div>
      {failed && <p role="alert" className="text-xs text-danger">Couldn&apos;t load that place. Try another one, or enter the coordinates.</p>}

      {showPanel && (
        <div
          ref={panelRef}
          popover="manual"
          style={{ position: "fixed", inset: "auto", margin: 0 }}
          className="max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1 text-sm text-foreground shadow-card"
        >
          <div id={listId} role="listbox" aria-label="Places">
            {results.map((result, index) => (
              <div
                key={result.place_id}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => active !== index && setActive(index)}
                onClick={() => choose(result)}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2 pointer-coarse:py-3 ${index === active ? "bg-subtle" : ""}`}
              >
                <Icon name="mapPin" className="mt-0.5 size-4 shrink-0 text-muted" />
                <span className="min-w-0">
                  <span className="block break-words font-medium">{result.main_text}</span>
                  {result.secondary_text && <span className="block break-words text-xs text-muted">{result.secondary_text}</span>}
                </span>
              </div>
            ))}
          </div>
          {results.length === 0 && (
            <p role="status" className="px-3 py-2.5 text-muted">
              {busy
                ? "Searching..."
                : search.isError
                  ? "Place search isn't available right now. You can enter the coordinates instead."
                  : "No places found. Try a nearby landmark, or enter the coordinates."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
