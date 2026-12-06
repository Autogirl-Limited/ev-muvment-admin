"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * The Muvment logo with a battery orbiting it like a moon round Saturn: a
 * tilted ring, the battery passing behind the logo on the far side and in
 * front of it on the near side, a little larger as it comes closer. Purely
 * decorative. With reduced motion the battery rests on the near side.
 */

// Ring geometry in the SVG's 400 x 400 space, centred at (200, 200).
const TILT_DEG = -18;
const ORBIT_RX = 182;
const ORBIT_RY = 52;
const PERIOD_MS = 9000;

function orbitPoint(angle: number) {
  const x = ORBIT_RX * Math.cos(angle);
  const y = ORBIT_RY * Math.sin(angle);
  const tilt = (TILT_DEG * Math.PI) / 180;
  return {
    left: ((200 + x * Math.cos(tilt) - y * Math.sin(tilt)) / 400) * 100,
    top: ((200 + x * Math.sin(tilt) + y * Math.cos(tilt)) / 400) * 100,
    // +1 at the front of the ring (nearest us), -1 at the back.
    depth: Math.sin(angle),
  };
}

function Battery() {
  return (
    <svg viewBox="0 0 68 34" className="h-auto w-full drop-shadow-[0_6px_14px_rgba(76,149,255,0.55)]">
      <defs>
        <linearGradient id="orbit-charge" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0673ff" />
          <stop offset="1" stopColor="#7cc4ff" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="2" width="58" height="30" rx="8" fill="#06142e" fillOpacity="0.85" stroke="#ffffff" strokeWidth="2.5" />
      <rect x="61" y="11" width="5.5" height="12" rx="2.2" fill="#ffffff" />
      <rect x="6" y="6.5" width="40" height="21" rx="4.5" fill="url(#orbit-charge)" />
      <path d="M28.5 9 20 18.6h6l-2 6.9 8.6-9.8h-6.1l2-6.7z" fill="#ffffff" />
    </svg>
  );
}

export function OrbitLogo({ className = "" }: { className?: string }) {
  const moon = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = moon.current;
    if (!node) return;
    const place = (angle: number) => {
      const { left, top, depth } = orbitPoint(angle);
      node.style.left = `${left}%`;
      node.style.top = `${top}%`;
      node.style.zIndex = depth > 0 ? "30" : "10";
      node.style.opacity = String(0.55 + 0.45 * ((depth + 1) / 2));
      node.style.transform = `translate(-50%, -50%) rotate(${TILT_DEG}deg) scale(${0.78 + 0.22 * ((depth + 1) / 2)})`;
    };

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      place(Math.PI * 0.35 + (((now - started) % PERIOD_MS) / PERIOD_MS) * Math.PI * 2);
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      if (still.matches) place(Math.PI * 0.35);
      else frame = requestAnimationFrame(tick);
    };
    start();
    still.addEventListener("change", start);
    return () => {
      cancelAnimationFrame(frame);
      still.removeEventListener("change", start);
    };
  }, []);

  const ring = (part: "back" | "front") => (
    <svg viewBox="0 0 400 400" className={`absolute inset-0 size-full ${part === "back" ? "z-0" : "z-20"}`}>
      <defs>
        <linearGradient id={`orbit-ring-${part}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#bcd8ff" stopOpacity="0.15" />
          <stop offset="0.5" stopColor="#bcd8ff" stopOpacity={part === "front" ? 0.85 : 0.45} />
          <stop offset="1" stopColor="#bcd8ff" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <g transform={`translate(200 200) rotate(${TILT_DEG})`} fill="none">
        {part === "back" ? (
          <>
            {/* A soft wide band and the thin orbit line, like Saturn's rings. */}
            <ellipse rx="150" ry="43" stroke="#4c95ff" strokeOpacity="0.22" strokeWidth="14" />
            <ellipse rx={ORBIT_RX} ry={ORBIT_RY} stroke={`url(#orbit-ring-${part})`} strokeWidth="1.6" />
          </>
        ) : (
          // Only the near half crosses in front of the logo.
          <>
            <path d="M150 0 A150 43 0 0 1 -150 0" stroke="#4c95ff" strokeOpacity="0.3" strokeWidth="14" />
            <path d={`M${ORBIT_RX} 0 A${ORBIT_RX} ${ORBIT_RY} 0 0 1 -${ORBIT_RX} 0`} stroke={`url(#orbit-ring-${part})`} strokeWidth="1.8" />
          </>
        )}
      </g>
    </svg>
  );

  return (
    <div aria-hidden className={`pointer-events-none relative aspect-square ${className}`}>
      {ring("back")}
      <div className="absolute inset-[32%] z-[15]">
        <div className="absolute -inset-[35%] rounded-full bg-[#0673ff]/45 blur-3xl" />
        <div className="relative size-full overflow-hidden rounded-[28%] shadow-[0_18px_50px_-12px_rgba(6,115,255,0.8)] ring-1 ring-white/25">
          <Image src="/brand/logo-512.png" alt="" fill sizes="12rem" priority className="object-cover" />
        </div>
      </div>
      {ring("front")}
      <div ref={moon} className="absolute w-[20%] will-change-transform" style={{ left: "50%", top: "80%" }}>
        <Battery />
      </div>
    </div>
  );
}
