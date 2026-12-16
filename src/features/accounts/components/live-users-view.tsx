"use client";

import { useState } from "react";
import { MoreHorizontalIcon, UserPlusIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { Loaded, NativeSelect } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import type { AccessRole, BcmsUser } from "@/lib/bcms-client/types";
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

  async function setActive(user: BcmsUser, isActive: boolean) {
    const reply = await run(() => bcmsSend("PATCH", `/users/${user.id}`, { isActive }), isActive ? `${nameOf(user)} reactivated` : `${nameOf(user)} deactivated`);
    if (reply.ok) {
      setDeactivating(null);
      users.reload();
    }
  }
  async function resend(user: BcmsUser) {
    const reply = await run(() => bcmsSend<{ inviteSent: boolean }>("POST", `/users/${user.id}/resend-invite`));
    if (reply.ok) announceInvite(reply.data.inviteSent, user.email);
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
              {u.status === "invited" && u.isActive ? <DropdownMenuItem onClick={() => void resend(u)}>Resend invitation</DropdownMenuItem> : null}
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
        description="Invite people and choose what they can access. Each person sets their own password from the email they receive."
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
          onDone={() => {
            setDialog(null);
            users.reload();
          }}
        />
      ) : null}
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

/** The account exists either way; only the email may have failed. */
function announceInvite(sent: boolean, email: string) {
  if (sent) toast.success("Invitation sent", { description: email });
  else toast.warning("The invitation email could not be sent", { description: `Use “Resend invitation” for ${email} to try again.` });
}

function UserDialog({ user, isMe, onClose, onDone }: { user?: BcmsUser; isMe: boolean; onClose: () => void; onDone: () => void }) {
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
    const reply = await run(() => bcmsSend<{ inviteSent: boolean }>("POST", "/users", input));
    if (reply.ok) {
      announceInvite(reply.data.inviteSent, input.email);
      onDone();
    } else setErrors(reply.fields);
  }

  return (
    <FormDialog
      title={user ? `Edit ${nameOf(user)}` : "Invite user"}
      description={user ? undefined : "They get an email with a link to set their password."}
      submitLabel={user ? "Save" : "Send invitation"}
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
