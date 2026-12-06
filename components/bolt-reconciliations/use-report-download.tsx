"use client";

import { useMutation } from "@tanstack/react-query";

import { useToast } from "@/components/ui/toast";
import { downloadConfirm, useConfirm } from "@/components/ui/use-confirm";
import { ApiError } from "@/lib/api/browser";
import { getReportDownload } from "@/lib/api/bolt-reconciliations";

/**
 * Fetches a short-lived signed link and hands it to the browser. The link's
 * Content-Disposition saves the file under its original name, so the page
 * stays where it is. Asks first, so nobody saves a file by accident: render
 * the returned `dialog`.
 */
export function useReportDownload() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const mutation = useMutation({
    mutationFn: (id: string) => getReportDownload(id),
    onSuccess: ({ url, file_name }) => {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file_name;
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : "The file couldn't be downloaded. Please try again."),
  });
  return {
    download: (id: string, fileName?: string) =>
      confirm(
        downloadConfirm({
          format: "file",
          what: fileName ? <>the original Bolt report <strong className="text-foreground [overflow-wrap:anywhere]">{fileName}</strong></> : "the original Bolt report",
          action: () => mutation.mutate(id),
        }),
      ),
    dialog,
    pendingId: mutation.isPending ? mutation.variables : null,
  };
}
