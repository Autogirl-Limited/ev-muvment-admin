import Image from "next/image";

/**
 * The Muvment mark: white chevrons on the brand blue square (the same artwork
 * as the customer app icon and our favicon). It keeps its own colours in light
 * and dark mode, so it always looks like the logo.
 */
export function LogoMark({ className = "size-9" }: { className?: string }) {
  return (
    <span aria-hidden className={`relative block shrink-0 overflow-hidden rounded-[28%] shadow-sm shadow-[#0673ff]/25 ${className}`}>
      <Image src="/brand/logo-192.png" alt="" fill sizes="96px" className="object-cover" priority />
    </span>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark />
      <span className="text-lg font-semibold tracking-tight">EV Muvment</span>
    </span>
  );
}
