"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { dateLabel } from "@/components/ui/date-range-picker";
import { ApiError } from "@/lib/api/browser";

export interface ConfirmOptions {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  /** `primary` for everyday actions, `danger` (default) for ones that remove or undo something. */
  tone?: "danger" | "primary";
  /**
   * The work to do once they say yes. The dialog stays open with a spinner
   * until it finishes, and shows any failure inline so they can try again.
   */
  action?: () => unknown;
  /** Shown when `action` fails with something other than an API message. */
  errorFallback?: string;
}

export type DownloadFormat = "csv" | "xlsx" | "pdf" | "file";

const FORMAT_NAME: Record<DownloadFormat, string> = {
  csv: "CSV file",
  xlsx: "Excel file",
  pdf: "PDF",
  file: "file",
};

const FORMAT_HINT: Record<DownloadFormat, string> = {
  csv: "a CSV file (opens in Excel, Google Sheets or Numbers)",
  xlsx: "an Excel spreadsheet (.xlsx)",
  pdf: "a PDF document",
  file: "a file",
};

/** Plain-words confirmation for a download, so nobody saves a file by accident. */
export function downloadConfirm({
  format,
  what,
  action,
  sensitive = true,
}: {
  format: DownloadFormat;
  /** What's in the file, e.g. "every ride from 1 Nov to 7 Nov". */
  what: ReactNode;
  action: () => unknown;
  /** Adds a gentle reminder that the file holds people's details. */
  sensitive?: boolean;
}): ConfirmOptions {
  return {
    title: `Download the ${FORMAT_NAME[format]}?`,
    confirmLabel: "Yes, download",
    tone: "primary",
    errorFallback: "The download didn't work. Please try again.",
    action,
    body: (
      <>
        <p>
          You&apos;re about to download {what} as {FORMAT_HINT[format]}. It will be saved to this device, usually in your Downloads folder.
        </p>
        {sensitive && <p>It has drivers&apos; names and money details, so please keep it safe and only share it with people who need it.</p>}
      </>
    ),
  };
}

/** "1 Nov 2026", "1 Nov 2026 to 7 Nov 2026" or "all dates", for confirmation messages. */
export function periodWords(from?: string | null, to?: string | null) {
  if (!from && !to) return "all dates";
  if (from && (!to || from === to)) return dateLabel(from);
  if (!from) return `up to ${dateLabel(to!)}`;
  return `${dateLabel(from)} to ${dateLabel(to!)}`;
}

function messageOf(error: unknown, fallback: string) {
  if (error instanceof ApiError) return error.message;
  return fallback;
}

/**
 * Ask before doing something: `const { confirm, dialog } = useConfirm()`, render
 * `{dialog}`, then `onClick={() => confirm({ title, body, confirmLabel, action })}`.
 * Resolves `true` once they agree (and `action` has finished), `false` if they back out.
 */
export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOptions(null);
    setLoading(false);
    setError(null);
  }, []);

  const confirm = useCallback((next: ConfirmOptions) => {
    resolver.current?.(false);
    setError(null);
    setLoading(false);
    setOptions(next);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const onConfirm = async () => {
    if (!options) return;
    if (!options.action) {
      settle(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await options.action();
      settle(true);
    } catch (reason) {
      setLoading(false);
      setError(messageOf(reason, options.errorFallback ?? "That didn't work. Please try again."));
    }
  };

  const dialog = (
    <ConfirmDialog
      open={options !== null}
      onClose={() => settle(false)}
      onConfirm={onConfirm}
      title={options?.title ?? ""}
      confirmLabel={options?.confirmLabel ?? "Continue"}
      tone={options?.tone ?? "danger"}
      loading={loading}
      error={error}
    >
      {options?.body}
    </ConfirmDialog>
  );

  return { confirm, dialog };
}
