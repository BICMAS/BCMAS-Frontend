"use client";

import { PlusIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Field } from "@/components/shared/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  createBcmsAccessRole,
  listBcmsAccessRoles,
  listBcmsPermissions,
  type AccessRoleField,
} from "@/features/accounts/services/access-roles";
import type { BcmsAccessRole, BcmsPermission } from "@/lib/bcms-api";

type Loaded<T> = { state: "loading" } | { state: "loaded"; value: T } | { state: "failed"; message: string };

/**
 * The organisation's access roles in BCMS: what each lets its holders do. Separate from job roles
 * (positions, in the Roles Directory). Shown when the app signs in live.
 */
export function AccessRolesPanel() {
  const [roles, setRoles] = useState<Loaded<BcmsAccessRole[]>>({ state: "loading" });
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const result = await listBcmsAccessRoles();
    setRoles(result.ok ? { state: "loaded", value: result.roles } : { state: "failed", message: result.message });
  }, []);

  useEffect(() => {
    let current = true;
    void listBcmsAccessRoles().then((result) => {
      if (current) setRoles(result.ok ? { state: "loaded", value: result.roles } : { state: "failed", message: result.message });
    });
    return () => {
      current = false;
    };
  }, []);

  return (
    <section aria-labelledby="access-roles-heading" className="rounded-xl border border-border-slate bg-white p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="access-roles-heading" className="text-sm font-bold text-navy">
            Access roles
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            What people may do in BCMS. These are not job roles: positions and their skills live in the Roles Directory.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setRoles({ state: "loading" });
              void load();
            }}
          >
            <RefreshCwIcon aria-hidden /> Refresh
          </Button>
          <Button type="button" size="sm" onClick={() => setCreating(true)}>
            <PlusIcon aria-hidden /> Create access role
          </Button>
        </div>
      </div>

      {roles.state === "loading" ? <p className="mt-4 text-sm text-slate-500">Loading access roles…</p> : null}
      {roles.state === "failed" ? (
        <p role="alert" className="mt-4 text-sm text-red-600">
          {roles.message}
        </p>
      ) : null}
      {roles.state === "loaded" ? (
        roles.value.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No access roles yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-border-slate">
            {roles.value.map((role) => (
              <li key={role.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-bold text-navy">
                    {role.name} {role.isSystem ? <Badge variant="info">Built in</Badge> : null}
                  </p>
                  {role.description ? <p className="text-xs text-slate-500">{role.description}</p> : null}
                </div>
                <p className="text-xs text-slate-500">
                  {role.isSystem ? "Every permission" : role.permissions.length ? role.permissions.join(", ") : "No permissions"}
                  {role.userCount !== null ? ` · ${role.userCount} ${role.userCount === 1 ? "person" : "people"}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {creating ? (
        <CreateAccessRoleDialog
          onClose={() => setCreating(false)}
          onCreated={(role) => {
            setCreating(false);
            setRoles((current) => (current.state === "loaded" ? { state: "loaded", value: [...current.value, role] } : current));
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

/** `POST /roles`: a name, an optional description, and the permissions it grants. */
function CreateAccessRoleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (role: BcmsAccessRole) => void }) {
  const [permissions, setPermissions] = useState<Loaded<BcmsPermission[]>>({ state: "loading" });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [errors, setErrors] = useState<Partial<Record<AccessRoleField, string>>>({});
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let current = true;
    void listBcmsPermissions().then((result) => {
      if (current) setPermissions(result.ok ? { state: "loaded", value: result.permissions } : { state: "failed", message: result.message });
    });
    return () => {
      current = false;
    };
  }, []);

  const toggle = (key: string) => setChosen((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setErrors({ name: "Name is required" });
      return;
    }
    setPending(true);
    try {
      const result = await createBcmsAccessRole({ name: name.trim(), description: description.trim() || null, permissions: chosen });
      if (result.ok) {
        toast.success("Access role created", { description: result.role.name });
        onCreated(result.role);
      } else {
        setErrors(result.fields);
        toast.error(result.message);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Create access role</DialogTitle>
            <DialogDescription>Choose what people with this role may do. You can only grant permissions you hold yourself.</DialogDescription>
          </DialogHeader>
          <Field label="Name" htmlFor="access-role-name" error={errors.name}>
            <Input id="access-role-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. HR Manager" />
          </Field>
          <Field label="Description" htmlFor="access-role-description" error={errors.description}>
            <Textarea
              id="access-role-description"
              value={description}
              maxLength={300}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Manages people and structure"
            />
          </Field>
          <fieldset>
            <legend className="text-xs font-bold tracking-wide text-slate-500 uppercase">Permissions</legend>
            {permissions.state === "loading" ? <p className="mt-2 text-sm text-slate-500">Loading permissions…</p> : null}
            {permissions.state === "failed" ? (
              <p role="alert" className="mt-2 text-sm text-red-600">
                {permissions.message}
              </p>
            ) : null}
            {permissions.state === "loaded" ? (
              <ul className="mt-2 space-y-2">
                {permissions.value.map((permission) => (
                  <li key={permission.key}>
                    <label className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 size-4 accent-navy"
                        checked={chosen.includes(permission.key)}
                        onChange={() => toggle(permission.key)}
                      />
                      <span>
                        <span className="font-mono text-xs font-bold text-navy">{permission.key}</span>
                        <span className="block text-slate-500">{permission.description}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
            {errors.permissions ? <p className="mt-2 text-sm text-red-600">{errors.permissions}</p> : null}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || permissions.state !== "loaded"}>
              {pending ? "Creating…" : "Create role"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
