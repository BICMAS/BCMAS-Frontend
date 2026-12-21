"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, MoreHorizontalIcon, UserPlusIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { Loaded, NativeSelect } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { EmployeeFormDialog } from "@/features/employees/components/live-employee-form";
import { addEmployee } from "@/features/employees/services/bcms-employees";
import { bcmsSend, query } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import type { AccessRole, BcmsUser, EmployeeList } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

import { AccessRolesPanel } from "./access-roles-panel";

const SEEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const PAGE_SIZE = 20;
const nameOf = (u: BcmsUser) => `${u.firstName} ${u.lastName}`.trim();

/** The organisation's people and what they may do (GET /users, /roles). */
export function LiveUsersView() {
  const users = useBcms<{ users: BcmsUser[] }>("/users");
  const canManage = useCan("users.manage");
  const me = useSessionStore((s) => s.user.email.toLowerCase());
  const { busy, run } = useBcmsAction();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<"invite" | BcmsUser | null>(null);
  const [deactivating, setDeactivating] = useState<BcmsUser | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  // Someone just invited, to offer adding to the employee directory once the invite link is dealt with.
  const [invited, setInvited] = useState<Person | null>(null);
  const canAddEmployees = useCan("employees.manage");

  async function setActive(user: BcmsUser, isActive: boolean) {
    const reply = await run(() => bcmsSend("PATCH", `/users/${user.id}`, { isActive }), isActive ? `${nameOf(user)} reactivated` : `${nameOf(user)} deactivated`);
    if (reply.ok) {
      setDeactivating(null);
      users.reload();
    }
  }
  async function resend(user: BcmsUser) {
    const reply = await run(() => bcmsSend<InviteReply>("POST", `/users/${user.id}/resend-invite`));
    if (reply.ok) showInvite(reply.data, { name: nameOf(user), email: user.email, renewed: true }, setInvite);
  }

  const columns: DataTableColumn<BcmsUser>[] = [
    {
      id: "name",
      header: "Person",
      cell: (u) => (
        <div>
          <p className="font-bold text-navy">
            {nameOf(u)}
            {u.email.toLowerCase() === me ? " (you)" : ""}
          </p>
          <p className="text-xs text-slate-500">{u.email}</p>
        </div>
      ),
    },
    { id: "role", header: "Access role", cell: (u) => u.role?.name ?? "—" },
    {
      id: "status",
      header: "Status",
      cell: (u) =>
        !u.isActive ? <Badge variant="error">Deactivated</Badge> : u.status === "invited" ? <Badge variant="info">Invited</Badge> : <Badge variant="success">Active</Badge>,
    },
    { id: "seen", header: "Last sign-in", cell: (u) => (u.lastLoginAt ? SEEN.format(new Date(u.lastLoginAt)) : "—") },
    {
      id: "actions",
      header: "Actions",
      headerClassName: "text-right",
      className: "text-right",
      cell: (u) =>
        canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={`Actions for ${nameOf(u)}`} />}>
              <MoreHorizontalIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem onClick={() => setDialog(u)}>Edit</DropdownMenuItem>
              {u.status === "invited" && u.isActive ? <DropdownMenuItem onClick={() => void resend(u)}>Copy invite link</DropdownMenuItem> : null}
              {u.email.toLowerCase() === me ? null : u.isActive ? (
                <DropdownMenuItem onClick={() => setDeactivating(u)}>Deactivate</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => void setActive(u, true)}>Reactivate</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Invite people and choose what they can access. Each person sets their own password from the link you send them."
        actions={
          canManage ? (
            <Button type="button" onClick={() => setDialog("invite")}>
              <UserPlusIcon aria-hidden /> Invite user
            </Button>
          ) : null
        }
      />
      <AccessRolesPanel />
      <SearchField
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(0);
        }}
        placeholder="Search by name, email or access role…"
        aria-label="Search users"
      />
      <Loaded resource={users}>
        {({ users: all }) => {
          const term = search.trim().toLowerCase();
          const rows = all.filter((u) => `${nameOf(u)} ${u.email} ${u.role?.name ?? ""}`.toLowerCase().includes(term));
          const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
          const at = Math.min(page, pages - 1);
          return (
            <DataTable
              columns={columns}
              data={rows.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE)}
              emptyMessage="Nobody matches."
              pageIndex={at}
              pageCount={pages}
              onPreviousPage={() => setPage(at - 1)}
              onNextPage={() => setPage(at + 1)}
              totalLabel={`${rows.length} ${rows.length === 1 ? "person" : "people"}`}
            />
          );
        }}
      </Loaded>
      {dialog ? (
        <UserDialog
          user={dialog === "invite" ? undefined : dialog}
          isMe={dialog !== "invite" && dialog.email.toLowerCase() === me}
          onClose={() => setDialog(null)}
          onInvited={(next, person) => {
            if (next) setInvite(next);
            if (canAddEmployees) setInvited(person);
          }}
          onDone={() => {
            setDialog(null);
            users.reload();
          }}
        />
      ) : null}
      {invite ? <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} /> : null}
      {invited && !invite && !dialog ? <DirectoryPrompt key={invited.email} person={invited} onClose={() => setInvited(null)} /> : null}
      {deactivating ? (
        <FormDialog
          title={`Deactivate ${nameOf(deactivating)}?`}
          description="They can no longer sign in. You can reactivate them later."
          submitLabel="Deactivate"
          destructive
          busy={busy}
          onClose={() => setDeactivating(null)}
          onSubmit={() => void setActive(deactivating, false)}
        />
      ) : null}
    </div>
  );
}

/** BCMS no longer emails invitations: it returns the set-password link (`inviteUrl`) to pass on. */
type InviteReply = { inviteSent: boolean; inviteUrl?: string | null };
type Invite = { name: string; email: string; link: string; renewed: boolean };
type Person = { name: string; email: string };

/**
 * A sign-in account is not an employee record: inviting someone does not put them in the employee
 * directory. Offers to add them, with their name and email filled in; BCMS links the record to the
 * account by email. Says nothing if they are already in the directory.
 */
function DirectoryPrompt({ person, onClose }: { person: Person; onClose: () => void }) {
  const found = useBcms<EmployeeList>(`/employees${query({ search: person.email, status: "all", page: 1, pageSize: 5 })}`);
  const [adding, setAdding] = useState(false);
  const listed = found.data?.employees.some((e) => e.email.toLowerCase() === person.email);

  useEffect(() => {
    if (listed) onClose();
  }, [listed, onClose]);

  // Waits for the check; if it fails, offering anyway is harmless (BCMS refuses a duplicate email).
  if (found.loading || listed) return null;
  if (adding) {
    return (
      <EmployeeFormDialog
        initial={{ fullName: person.name, email: person.email }}
        onClose={onClose}
        onSubmit={addEmployee}
        onDone={onClose}
      />
    );
  }
  return (
    <FormDialog
      title={`Add ${person.name} to the employee directory?`}
      description={`${person.name} can sign in once they set a password, but is not in the employee directory yet. Add them with an employee ID, department and job role so their skills, growth plan and line manager are tracked.`}
      submitLabel="Add to directory"
      cancelLabel="Not now"
      onClose={onClose}
      onSubmit={() => setAdding(true)}
    />
  );
}

/**
 * The same token on this app's own /set-password page: BCMS builds the link from its APP_URL, which may
 * not be this app's address. Null when there is no usable link.
 */
export function inviteLinkOnThisApp(inviteUrl: string | null | undefined, origin: string): string | null {
  if (!inviteUrl) return null;
  try {
    const token = new URL(inviteUrl).searchParams.get("token");
    if (!token) return null;
    const link = new URL("/set-password", origin);
    link.searchParams.set("token", token);
    return link.toString();
  } catch {
    return null;
  }
}

/** Shows the link to copy. A BCMS that still emails invitations returns no link: say whether the email went. */
function showInvite(reply: InviteReply, who: Omit<Invite, "link">, open: (invite: Invite) => void) {
  const link = inviteLinkOnThisApp(reply.inviteUrl, window.location.origin);
  if (link) open({ ...who, link });
  else if (reply.inviteSent) toast.success("Invitation sent", { description: who.email });
  else toast.warning("The invitation email could not be sent", { description: `Use “Copy invite link” for ${who.email} to try again.` });
}

/** The set-password link, to copy and send to the person (BCMS does not email it). */
function InviteLinkDialog({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopied(true);
      toast.success("Invite link copied");
    } catch {
      toast.error("Could not copy. Select the link and copy it yourself.");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{invite.renewed ? "New invite link" : "Invite link ready"}</DialogTitle>
          <DialogDescription>
            Copy this link and send it to {invite.name} ({invite.email}). They open it to set their password.
            {invite.renewed ? " Earlier links no longer work." : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <label htmlFor="user-invite-link" className="text-xs font-bold tracking-wide text-slate-500 uppercase">
            Set-password link
          </label>
          <div className="flex gap-2">
            <Input id="user-invite-link" readOnly value={invite.link} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <Button type="button" variant="outline" onClick={() => void copy()} aria-label="Copy invite link">
              {copied ? <CheckIcon className="size-4" aria-hidden /> : <CopyIcon className="size-4" aria-hidden />}
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
          <p className="text-xs text-slate-500">
            Anyone with this link can set this person&apos;s password. Send it only to {invite.email}. It works once; use “Copy invite link” on their row for a new one.
          </p>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserDialog({
  user,
  isMe,
  onClose,
  onDone,
  onInvited,
}: {
  user?: BcmsUser;
  isMe: boolean;
  onClose: () => void;
  onDone: () => void;
  onInvited: (invite: Invite | null, person: Person) => void;
}) {
  const roles = useBcms<{ roles: AccessRole[] }>("/roles");
  const { busy, run } = useBcmsAction();
  const [form, setForm] = useState({ firstName: user?.firstName ?? "", lastName: user?.lastName ?? "", email: user?.email ?? "", roleId: user?.role?.id ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit() {
    const input = { firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim().toLowerCase(), roleId: form.roleId };
    const problems: Record<string, string> = {};
    if (!input.firstName) problems.firstName = "First name is required";
    if (!input.lastName) problems.lastName = "Last name is required";
    if (!user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) problems.email = "Enter a valid email address";
    if (!input.roleId && !isMe) problems.roleId = "Choose an access role";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    if (user) {
      const change = { firstName: input.firstName, lastName: input.lastName, ...(isMe || input.roleId === user.role?.id ? {} : { roleId: input.roleId }) };
      const reply = await run(() => bcmsSend("PATCH", `/users/${user.id}`, change), "Saved");
      if (reply.ok) onDone();
      else setErrors(reply.fields);
      return;
    }
    const reply = await run(() => bcmsSend<InviteReply>("POST", "/users", input));
    if (reply.ok) {
      const person = { name: `${input.firstName} ${input.lastName}`, email: input.email };
      let invite: Invite | null = null;
      showInvite(reply.data, { ...person, renewed: false }, (next) => (invite = next));
      onInvited(invite, person);
      onDone();
    } else setErrors(reply.fields);
  }

  return (
    <FormDialog
      title={user ? `Edit ${nameOf(user)}` : "Invite user"}
      description={user ? undefined : "You get a link to copy and send them, so they can set their password."}
      submitLabel={user ? "Save" : "Create invite link"}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" htmlFor="user-first" error={errors.firstName}>
          <Input id="user-first" value={form.firstName} maxLength={100} onChange={(e) => set("firstName")(e.target.value)} />
        </Field>
        <Field label="Last name" htmlFor="user-last" error={errors.lastName}>
          <Input id="user-last" value={form.lastName} maxLength={100} onChange={(e) => set("lastName")(e.target.value)} />
        </Field>
      </div>
      <Field label="Email" htmlFor="user-email" error={errors.email} hint={user ? "An email address cannot be changed." : undefined}>
        <Input id="user-email" type="email" value={form.email} disabled={!!user} onChange={(e) => set("email")(e.target.value)} />
      </Field>
      <Field label="Access role" htmlFor="user-role" error={errors.roleId ?? roles.error?.message} hint={isMe ? "You cannot change your own access role." : undefined}>
        <NativeSelect id="user-role" value={form.roleId} disabled={isMe || !roles.data} onChange={(e) => set("roleId")(e.target.value)}>
          <option value="">{roles.loading ? "Loading…" : "Choose an access role"}</option>
          {(roles.data?.roles ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
    </FormDialog>
  );
}
