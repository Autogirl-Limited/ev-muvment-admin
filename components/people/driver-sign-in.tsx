"use client";

import { Icon } from "@/components/dashboard/screen-kit";
import { Card } from "@/components/people/people-parts";
import type { LoginMethod, Passkey } from "@/lib/api/types";
import type { ManagedUser } from "@/lib/api/users";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format";
import { useUserPasskeys } from "@/lib/query/users";

const METHODS: Record<LoginMethod, { label: string; short: string; tag: string; icon: "fingerprint" | "key" }> = {
  PASSKEY: { label: "Fingerprint or face", short: "fingerprint or face", tag: "Fingerprint", icon: "fingerprint" },
  PASSWORD: { label: "Password", short: "password", tag: "Password", icon: "key" },
};

const methodOf = (user: ManagedUser) => (user.last_login_method ? METHODS[user.last_login_method] : null);

/** One line for headers: "Signed in 2 h ago with fingerprint or face". */
export function LastSignInLine({ user }: { user: ManagedUser }) {
  if (!user.last_login_at) return null;
  const method = methodOf(user);
  return (
    <span className="inline-flex items-center gap-1" title={formatDateTime(user.last_login_at)}>
      <Icon name={method?.icon ?? "clock"} className="size-3.5 shrink-0" />
      Signed in {inSentence(user.last_login_at)}
      {method && ` with ${method.short}`}
    </span>
  );
}

/** For table rows: the time, with the method under it. */
export function LastSignInCell({ user }: { user: ManagedUser }) {
  if (!user.last_login_at) return <p className="text-xs text-muted">No sign-in yet</p>;
  const method = methodOf(user);
  return (
    <div className="text-sm" title={formatDateTime(user.last_login_at)}>
      <p className="whitespace-nowrap">{formatRelative(user.last_login_at)}</p>
      {method && (
        <p className="flex items-center gap-1 whitespace-nowrap text-xs text-muted">
          <Icon name={method.icon} className="size-3.5 shrink-0" />
          {method.tag}
        </p>
      )}
    </div>
  );
}

/** The same on one compact line, for rows with no room for a column. */
export function LastSignInTag({ user }: { user: ManagedUser }) {
  if (!user.last_login_at) return "No sign-in yet";
  const method = methodOf(user);
  return (
    <span className="flex min-w-0 items-center gap-1" title={`Last sign-in: ${formatDateTime(user.last_login_at)}`}>
      <Icon name={method?.icon ?? "clock"} className="size-3.5 shrink-0" />
      <span className="truncate">
        <span className="sr-only">Last sign-in </span>
        {formatRelative(user.last_login_at)}
        {method && ` · ${method.tag}`}
      </span>
    </span>
  );
}

function inSentence(iso: string) {
  const text = formatRelative(iso);
  if (text === "Just now") return "just now";
  return text.endsWith("ago") ? text : `on ${text}`;
}

const lastUse = (passkey: Passkey) => passkey.last_used_at ?? "";

/** How the driver last signed in, and every device they can sign in from without a password. */
export function DriverSignInCard({ driver }: { driver: ManagedUser }) {
  const passkeys = useUserPasskeys(driver.id);
  const method = methodOf(driver);
  // Most recently used first; never-used ones last.
  const items = [...(passkeys.data ?? [])].sort((a, b) => lastUse(b).localeCompare(lastUse(a)));
  // Only worth showing when they differ: a passkey works on one address only.
  const showSite = new Set(items.map((item) => item.site)).size > 1;

  return (
    <Card title="Sign-in" icon="lock">
      <div className="flex items-start gap-3 px-4 py-4 sm:px-5">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${driver.last_login_at ? "bg-brand-soft text-brand" : "bg-subtle text-muted"}`}>
          <Icon name={method?.icon ?? "clock"} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted">Last sign-in</p>
          {driver.last_login_at ? (
            <>
              <p className="font-semibold">{formatRelative(driver.last_login_at)}</p>
              <p className="mt-0.5 break-words text-sm">
                {method ? method.label : "Method not recorded"}
                {driver.last_login_device && ` on ${driver.last_login_device}`}
              </p>
              <p className="mt-0.5 text-xs text-muted">{formatDateTime(driver.last_login_at)}</p>
            </>
          ) : (
            <>
              <p className="font-semibold">No sign-in yet</p>
              <p className="mt-0.5 text-sm text-muted">The time and method show here once they sign in.</p>
            </>
          )}
        </div>
      </div>

      <div className="border-t border-border px-4 py-4 sm:px-5">
        <h3 className="flex items-center justify-between text-sm font-medium">
          Passkeys
          {items.length > 0 && <span className="text-xs font-normal tabular-nums text-muted">{items.length} {items.length === 1 ? "device" : "devices"}</span>}
        </h3>
        {passkeys.isPending ? (
          <div role="status" aria-label="Loading passkeys" className="mt-3 h-10 animate-pulse rounded-lg bg-subtle/60" />
        ) : passkeys.isError ? (
          <p className="mt-1 text-sm text-muted">
            Couldn&apos;t load passkeys.{" "}
            <button type="button" onClick={() => passkeys.refetch()} className="font-medium text-brand hover:underline">Try again</button>
          </p>
        ) : items.length === 0 ? (
          <p className="mt-1 text-sm text-muted">None set up. This driver signs in with a password.</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {items.map((item) => (
              <li key={item.id} className="flex items-start gap-3 py-3 last:pb-0">
                <Icon name="fingerprint" className="mt-0.5 size-4 shrink-0 text-muted" />
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">{item.name}</p>
                  <p className="mt-0.5 text-xs text-muted" title={item.last_used_at ? formatDateTime(item.last_used_at) : undefined}>
                    {item.last_used_at ? `Last used ${inSentence(item.last_used_at)}` : "Not used yet"}
                  </p>
                  <p className="text-xs text-muted">Added {formatDate(item.created_at)}</p>
                  {showSite && item.site && <p className="break-all text-xs text-muted">For {item.site}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="border-t border-border px-4 py-3 text-xs text-muted sm:px-5">
        The app keeps drivers signed in, so they may have used it since their last sign-in.
      </p>
    </Card>
  );
}
