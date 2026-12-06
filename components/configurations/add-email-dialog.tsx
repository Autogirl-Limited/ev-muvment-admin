"use client";

import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";

import { Icon } from "@/components/dashboard/screen-kit";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ModalActions } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api/browser";
import { addGroupEmail, type GroupExternalEmail } from "@/lib/api/checklists-groups";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Adds an outside email address (someone without an app account) to a report group. */
export function AddEmailDialog({
  groupId,
  existing,
  onClose,
  onAdded,
}: {
  groupId: string;
  existing: string[];
  onClose: () => void;
  onAdded: (email: GroupExternalEmail) => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const trimmed = email.trim();
  const duplicate = existing.some((item) => item.toLowerCase() === trimmed.toLowerCase());
  const invalid = !EMAIL.test(trimmed);
  const clientError = !touched ? undefined : !trimmed ? "Enter an email address" : invalid ? "That doesn't look like an email address" : duplicate ? "This address already gets the report" : undefined;

  const add = useMutation({
    mutationFn: () => addGroupEmail(groupId, { email: trimmed, name }),
    onSuccess: (item) => {
      toast.success(`${item.email} will get the report.`);
      onAdded(item);
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!trimmed || invalid || duplicate) return;
    add.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-muted">For people who don&apos;t use the admin app, like a finance or HR inbox. They get the same email and attachments.</p>
      <Field
        label="Email address"
        type="email"
        inputMode="email"
        autoComplete="off"
        autoFocus
        value={email}
        maxLength={320}
        onChange={(event) => setEmail(event.target.value)}
        onBlur={() => trimmed && setTouched(true)}
        placeholder="finance@company.com"
        error={clientError ?? (add.error ? (add.error instanceof ApiError ? add.error.message : "Couldn't add this address.") : undefined)}
      />
      <Field
        label="Name (optional)"
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. Finance team"
        hint="Used to greet them in the email."
      />
      <ModalActions>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={add.isPending}>
          <Icon name="plus" className="size-4" />
          Add email
        </Button>
      </ModalActions>
    </form>
  );
}
