"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { AddEmailDialog } from "@/components/configurations/add-email-dialog";
import { AddMembersDialog } from "@/components/configurations/group-detail-page";
import { EmptyState, Icon, IconButton } from "@/components/dashboard/screen-kit";
import { Avatar } from "@/components/people/people-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import { removeGroupEmail, removeGroupMember, type GroupExternalEmail } from "@/lib/api/checklists-groups";
import type { ReportRecipient } from "@/lib/api/daily-report";
import { fullName } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/navigation";
import { queryKeys } from "@/lib/query/keys";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

/** How many distinct addresses a report actually reaches (members and outside emails, deduplicated). */
export function reachCount(recipients: ReportRecipient[], externalEmails: GroupExternalEmail[]) {
  const seen = new Set<string>();
  recipients.filter((r) => r.receives && r.email).forEach((r) => seen.add(r.email!.trim().toLowerCase()));
  externalEmails.forEach((e) => seen.add(e.email.trim().toLowerCase()));
  return seen.size;
}

// ---------------------------------------------------------------- the card

/**
 * Everyone a report email goes to: app users in the group (with whether each
 * can actually receive it) and outside addresses. Adds and removes in place.
 */
export function ReportRecipientsCard({
  groupId,
  groupName,
  reportName,
  recipients,
  externalEmails,
  isAdmin,
  onChanged,
}: {
  groupId: string;
  groupName: string;
  /** e.g. "daily payment report", used in messages. */
  reportName: string;
  recipients: ReportRecipient[];
  externalEmails: GroupExternalEmail[];
  isAdmin: boolean;
  /** Refetch the screen's data after a change. */
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [addingPeople, setAddingPeople] = useState(false);
  const [addingEmail, setAddingEmail] = useState(false);
  const [removingMember, setRemovingMember] = useState<ReportRecipient | null>(null);
  const [removingEmail, setRemovingEmail] = useState<GroupExternalEmail | null>(null);

  const changed = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.groups.all });
    onChanged();
  };

  const removeMember = useMutation({
    mutationFn: (recipient: ReportRecipient) => removeGroupMember(groupId, recipient.id),
    onSuccess: (_, recipient) => {
      changed();
      setRemovingMember(null);
      toast.success(`${fullName(recipient)} won't get the ${reportName} any more.`);
    },
  });

  const removeEmail = useMutation({
    mutationFn: (item: GroupExternalEmail) => removeGroupEmail(groupId, item.id),
    onSuccess: (_, item) => {
      changed();
      setRemovingEmail(null);
      toast.success(`${item.email} won't get the ${reportName} any more.`);
    },
  });

  const reaching = reachCount(recipients, externalEmails);
  const blocked = recipients.filter((recipient) => !recipient.receives).length;
  const total = recipients.length + externalEmails.length;
  const group = { id: groupId, name: groupName, members: recipients.map((recipient) => ({ ...recipient, phone_number: null })) };

  const actions = (
    <>
      <Button variant="secondary" onClick={() => setAddingEmail(true)}>
        <Icon name="mail" className="size-4" />
        Add email
      </Button>
      <Button onClick={() => setAddingPeople(true)}>
        <Icon name="userPlus" className="size-4" />
        Add people
      </Button>
    </>
  );

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">
            Recipients <span className="font-normal tabular-nums text-muted">({total})</span>
          </h2>
          <p className="text-xs text-muted">
            {reaching} {reaching === 1 ? "inbox gets" : "inboxes get"} the email
            {blocked > 0 && <span className="text-danger"> · {blocked} can&apos;t receive it</span>}
          </p>
        </div>
        <div className="grid w-full gap-2 min-[360px]:grid-cols-2 sm:flex sm:w-auto [&>*]:whitespace-nowrap">{actions}</div>
      </header>

      {total === 0 ? (
        <EmptyState icon="mail" title={`Nobody gets the ${reportName} yet`}>
          Add staff from the app, or any email address. Until then, the scheduled send is skipped.
        </EmptyState>
      ) : (
        <>
          {recipients.length > 0 && (
            <>
              <p className="bg-subtle/60 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted sm:px-5">App users</p>
              <ul className="divide-y divide-border">
                {recipients.map((recipient) => (
                  <li key={recipient.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                    <Avatar person={recipient} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate text-sm font-medium">{fullName(recipient)}</span>
                        <Badge tone={recipient.user_type === "ADMIN" ? "brand" : "neutral"}>{ROLE_LABELS[recipient.user_type]}</Badge>
                      </p>
                      {recipient.receives ? (
                        <p className="text-xs text-muted [overflow-wrap:anywhere]">{recipient.email}</p>
                      ) : (
                        <p className="flex items-center gap-1 text-xs font-medium text-danger">
                          <Icon name="alertTriangle" className="size-3.5 shrink-0" />
                          <span className="min-w-0">{recipient.reason ?? "Won't receive it"}</span>
                        </p>
                      )}
                    </div>
                    <IconButton
                      label={`Stop sending to ${fullName(recipient)}`}
                      icon="userMinus"
                      tone="danger"
                      onClick={() => {
                        removeMember.reset();
                        setRemovingMember(recipient);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {externalEmails.length > 0 && (
            <>
              <p className="border-t border-border bg-subtle/60 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted first:border-t-0 sm:px-5">
                Other email addresses
              </p>
              <ul className="divide-y divide-border">
                {externalEmails.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                      <Icon name="mail" className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">{item.email}</p>
                      <p className="truncate text-xs text-muted">{item.name ?? "Outside the app"}</p>
                    </div>
                    <IconButton
                      label={`Stop sending to ${item.email}`}
                      icon="trash"
                      tone="danger"
                      onClick={() => {
                        removeEmail.reset();
                        setRemovingEmail(item);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <Modal open={addingPeople} onClose={() => setAddingPeople(false)} title={`Add people to the ${reportName}`} size="lg">
        {addingPeople && <AddMembersDialog group={group} isAdmin={isAdmin} onClose={() => setAddingPeople(false)} onAdded={changed} />}
      </Modal>

      <Modal open={addingEmail} onClose={() => setAddingEmail(false)} title="Add an email address">
        {addingEmail && (
          <AddEmailDialog
            groupId={groupId}
            existing={[...externalEmails.map((item) => item.email), ...recipients.map((r) => r.email ?? "").filter(Boolean)]}
            onClose={() => setAddingEmail(false)}
            onAdded={changed}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={removingMember !== null}
        onClose={() => setRemovingMember(null)}
        onConfirm={() => removingMember && removeMember.mutate(removingMember)}
        title="Stop sending the report?"
        confirmLabel="Remove"
        loading={removeMember.isPending}
        error={removeMember.error ? errorMessage(removeMember.error, "Couldn't remove this person.") : null}
      >
        <p>
          <strong className="font-semibold text-foreground">{removingMember ? fullName(removingMember) : ""}</strong> will stop getting the {reportName}. You can add them back at any time.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={removingEmail !== null}
        onClose={() => setRemovingEmail(null)}
        onConfirm={() => removingEmail && removeEmail.mutate(removingEmail)}
        title="Remove this address?"
        confirmLabel="Remove"
        loading={removeEmail.isPending}
        error={removeEmail.error ? errorMessage(removeEmail.error, "Couldn't remove this address.") : null}
      >
        <p>
          <strong className="font-semibold text-foreground [overflow-wrap:anywhere]">{removingEmail?.email}</strong> will stop getting the {reportName}.
        </p>
      </ConfirmDialog>
    </section>
  );
}
