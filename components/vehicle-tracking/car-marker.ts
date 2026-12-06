/**
 * Top-down car drawn as an SVG, used for every live vehicle on our maps instead
 * of a location pin. The nose points along `heading` (degrees clockwise from
 * north), the body takes the status colour, and a soft ring pulses around a
 * vehicle that is online so it is easy to spot.
 */

export const CAR_MARKER_SIZE = 52;

/** Slightly darker shade of a hex colour, for the roof and outline. */
function shade(hex: string, amount: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * (1 - amount))));
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`;
}

export function carMarkerSvg({ color, heading = 0, pulse = false }: { color: string; heading?: number | null; pulse?: boolean }) {
  const angle = Number.isFinite(heading) ? Math.round(((heading ?? 0) % 360 + 360) % 360) : 0;
  const dark = shade(color, 0.28);
  const ring = pulse
    ? `<circle cx="24" cy="24" r="13" fill="${color}" opacity="0.3">
         <animate attributeName="r" values="13;23" dur="1.8s" repeatCount="indefinite"/>
         <animate attributeName="opacity" values="0.32;0" dur="1.8s" repeatCount="indefinite"/>
       </circle>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <defs>
    <filter id="s" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#0f172a" flood-opacity="0.35"/>
    </filter>
  </defs>
  ${ring}
  <g filter="url(#s)">
    <g transform="rotate(${angle} 24 24)">
      <rect x="12.6" y="15.5" width="3.4" height="2.6" rx="1.1" fill="${dark}"/>
      <rect x="32" y="15.5" width="3.4" height="2.6" rx="1.1" fill="${dark}"/>
      <rect x="15" y="6" width="18" height="36" rx="7.5" fill="${color}" stroke="#ffffff" stroke-width="2"/>
      <path d="M18.2 15.4 Q24 12.6 29.8 15.4 L28.9 20.2 Q24 18.7 19.1 20.2 Z" fill="#e0f2fe" opacity="0.95"/>
      <rect x="19" y="20.8" width="10" height="11.6" rx="2.2" fill="${dark}"/>
      <path d="M19.1 33 Q24 34.4 28.9 33 L29.7 36.9 Q24 38.8 18.3 36.9 Z" fill="#e0f2fe" opacity="0.85"/>
      <circle cx="19.3" cy="8.6" r="1.4" fill="#fef9c3"/>
      <circle cx="28.7" cy="8.6" r="1.4" fill="#fef9c3"/>
      <rect x="18" y="39.4" width="3.2" height="1.3" rx="0.6" fill="#fecaca"/>
      <rect x="26.8" y="39.4" width="3.2" height="1.3" rx="0.6" fill="#fecaca"/>
    </g>
  </g>
</svg>`;
}

export function carMarkerUrl(options: Parameters<typeof carMarkerSvg>[0]) {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(carMarkerSvg(options))}`;
}

/** Compass bearing in degrees from one spot to another, for when the tracker doesn't send one. */
export function bearing(from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const y = Math.sin((to.lng - from.lng) * rad) * Math.cos(to.lat * rad);
  const x = Math.cos(from.lat * rad) * Math.sin(to.lat * rad) - Math.sin(from.lat * rad) * Math.cos(to.lat * rad) * Math.cos((to.lng - from.lng) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}
