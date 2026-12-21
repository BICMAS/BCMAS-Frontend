"use client";

import { useId, useState, type ReactNode } from "react";

import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

/** A dialog with a form. Mount it only while it is open. `onSubmit` closes it itself when it worked. */
export function FormDialog({
  title,
  description,
  submitLabel,
  cancelLabel = "Cancel",
  busy,
  disabled,
  destructive,
  wide,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  description?: ReactNode;
  submitLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  wide?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children?: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className={wide ? "max-h-[90vh] overflow-y-auto sm:max-w-2xl" : "max-h-[90vh] overflow-y-auto sm:max-w-lg"}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && !disabled) onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              {cancelLabel}
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy || disabled}>
              {busy ? "Working…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks for one piece of text (a reason, a note) before an action. */
export function TextDialog({
  title,
  description,
  label,
  submitLabel,
  minLength = 0,
  maxLength = 2000,
  initial = "",
  busy,
  destructive,
  onClose,
  onSubmit,
}: {
  title: string;
  description?: ReactNode;
  label: string;
  submitLabel: string;
  minLength?: number;
  maxLength?: number;
  initial?: string;
  busy?: boolean;
  destructive?: boolean;
  onClose: () => void;
  onSubmit: (text: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(initial);
  const [tried, setTried] = useState(false);
  const short = text.trim().length < minLength;
  return (
    <FormDialog
      title={title}
      description={description}
      submitLabel={submitLabel}
      busy={busy}
      destructive={destructive}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!short) onSubmit(text.trim());
      }}
    >
      <Field
        label={label}
        htmlFor={id}
        hint={minLength ? `At least ${minLength} characters.` : "Optional."}
        error={tried && short ? `Write at least ${minLength} characters.` : undefined}
      >
        <Textarea id={id} value={text} maxLength={maxLength} rows={4} onChange={(e) => setText(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
