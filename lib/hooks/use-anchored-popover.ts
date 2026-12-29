"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const GAP = 6;
const MARGIN = 8;

/**
 * Keeps a `popover="manual"` panel attached to its trigger. The panel lives in
 * the browser's top layer, so a scrolling modal or card never clips it. It
 * opens above the trigger when there isn't room below, and closes on an
 * outside press.
 */
export function useAnchoredPopover({
  open,
  onClose,
  anchorRef,
  panelRef,
  matchWidth = false,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** Make the panel exactly as wide as the trigger. */
  matchWidth?: boolean;
}) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!open || !anchor || !panel) return;
    if (typeof panel.showPopover === "function" && !panel.matches(":popover-open")) panel.showPopover();

    const place = () => {
      const rect = anchor.getBoundingClientRect();
      if (matchWidth) panel.style.width = `${rect.width}px`;
      const { offsetWidth: width, offsetHeight: height } = panel;
      const below = window.innerHeight - rect.bottom - GAP - MARGIN;
      const above = rect.top - GAP - MARGIN;
      const flip = below < height && above > below;
      panel.style.left = `${Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN))}px`;
      panel.style.top = `${flip ? Math.max(MARGIN, rect.top - GAP - height) : rect.bottom + GAP}px`;
    };
    place();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchor.contains(target) && !panel.contains(target)) close.current();
    };
    const onScroll = (event: Event) => {
      if (!panel.contains(event.target as Node)) place();
    };
    // The panel grows and shrinks (e.g. search results arriving).
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchorRef, panelRef, matchWidth]);
}
