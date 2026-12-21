"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PlusIcon, SearchIcon, ShieldUserIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { BcmsProblem, NativeSelect } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { Field } from "@/components/shared/field";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PlatformGate } from "@/features/platform/components/platform-gate";
import { listBcmsOrganisations } from "@/features/platform/services/bcms-organisations";
import { bcmsDownload, bcmsSend, query } from "@/lib/bcms-client";
import { useBcms } from "@/lib/bcms-client/hooks";
import type { BcmsOrganisation } from "@/lib/bcms-api";

import {
  atText,
  auditCategory,
  auditSummary,
  initials,
  isDone,
  isUuid,
  resolutionRate,
  startSupportSession,
  TICKET_PRIORITY,
  TICKET_STATUS,
  timeText,
  type AuditCategory,
  type AuditEntry,
  type AuditPage,
  type SupportSession,
  type Ticket,
  type TicketPage,
  type TicketPriority,
  type TicketStatus,
} from "../services/live-support";

const PAGE_SIZE = 8;
const filterClass = "h-9 rounded-lg border border-border-slate bg-white px-3 text-xs font-bold text-navy outline-none";
const formSelectClass = "h-11 w-full rounded-lg border border-border-slate bg-slate-50 px-4 text-sm text-navy outline-none";
const tenantSelectClass =
  "h-12 w-full rounded-xl border border-border-slate bg-slate-50 px-4 text-sm font-bold text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy";

/** The value, once it has stopped changing for a moment: a search box asks BCMS once, not per key. */
function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Active organisations from BCMS, for choosing a tenant. */
function useOrganisations() {
  const [state, setState] = useState<{ list: BcmsOrganisation[]; error: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    void listBcmsOrganisations().then((reply) => {
      if (!current) return;
      setState(reply.ok ? { list: reply.organisations.filter((o) => o.status !== "draft" && o.isActive !== false), error: null } : { list: [], error: reply.message });
    });
    return () => {
      current = false;
    };
  }, []);
  return state;
}

function Initials({ name }: { name: string | null | undefined }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border-slate bg-slate-100 text-[9px] font-bold text-navy" aria-hidden>
      {initials(name)}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Global Platform Audit
// ---------------------------------------------------------------------------------------------

const CATEGORY_VARIANT: Record<AuditCategory, "warning" | "success" | "info" | "secondary"> = {
  "Assumed Access": "warning",
  Provisioning: "success",
  Security: "info",
  Change: "secondary",
};

/** Every change made through BCMS, sign-in attempts and what support sessions did (`GET /platform/audit`). */
export function LivePlatformAudit() {
  const params = useSearchParams();
  const tenant = isUuid(params.get("tenant")) ? params.get("tenant")! : undefined;
  const [search, setSearch] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);
  const settled = useSettled(search.trim());
  const filters = { organisationId: tenant, outcome: outcome || undefined, search: settled || undefined };
  const audit = useBcms<AuditPage>(`/platform/audit${query({ ...filters, page, pageSize: PAGE_SIZE })}`);
  const [exporting, setExporting] = useState(false);

  const columns: DataTableColumn<AuditEntry>[] = [
    { id: "at", header: "Timestamp", cell: (row) => <span className="text-xs whitespace-nowrap text-slate-500">{atText(row.at)}</span> },
    {
      id: "admin",
      header: "Admin User",
      cell: (row) => (
        <div className="flex items-center gap-2">
          <Initials name={row.actor?.name ?? row.actor?.email} />
          <span className="font-bold text-navy">{row.actor?.name ?? row.actor?.email ?? "Unknown"}</span>
        </div>
      ),
    },
    {
      id: "category",
      header: "Event Category",
      cell: (row) => {
        const category = auditCategory(row);
        return <Badge variant={CATEGORY_VARIANT[category]}>{category}</Badge>;
      },
    },
    { id: "tenant", header: "Target Tenant", cell: (row) => <span className="text-xs font-medium">{row.organisation?.name ?? "Platform"}</span> },
    {
      id: "summary",
      header: "Action Summary",
      cell: (row) => <p className={row.outcome === "failure" ? "max-w-xs text-xs text-red-600" : "max-w-xs text-xs text-slate-600"}>{auditSummary(row)}</p>,
    },
    {
      id: "session",
      header: "Session ID",
      headerClassName: "text-right",
      className: "text-right font-mono text-[10px] text-slate-400",
      cell: (row) => (row.supportSessionId ? row.supportSessionId.slice(0, 8) : "—"),
    },
  ];

  const data = audit.data;
  return (
    <PlatformGate>
      <PageHeader
        title="Global Platform Audit"
        description="System-wide immutable logs for vendor-side administrative actions, tenant provisioning, and assumed support access events."
        actions={
          <Button
            type="button"
            variant="secondary"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              const problem = await bcmsDownload(`/platform/audit${query({ ...filters, format: "csv" })}`, `platform-audit-${new Date().toISOString().slice(0, 10)}.csv`);
              setExporting(false);
              if (problem) toast.error(problem);
              else toast.success("Security log exported");
            }}
          >
            Export Security Log
          </Button>
        }
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-xs flex-1">
          <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input
            value={search}
            onChange={(event) => (setSearch(event.target.value), setPage(1))}
            placeholder="Search logs..."
            className="pl-9"
            aria-label="Search logs"
          />
        </div>
        <select className={filterClass} value={outcome} aria-label="Outcome" onChange={(event) => (setOutcome(event.target.value), setPage(1))}>
          <option value="">Outcome: All Events</option>
          <option value="success">Succeeded</option>
          <option value="failure">Failed</option>
        </select>
        {tenant ? <span className="text-xs font-bold text-navy">Tenant {data?.entries[0]?.organisation?.name ?? "selected"}</span> : null}
      </div>

      {data ? (
        <DataTable
          columns={columns}
          data={data.entries}
          getRowId={(row) => row.id}
          pageIndex={data.pagination.page - 1}
          pageCount={Math.max(1, data.pagination.totalPages)}
          onPreviousPage={() => setPage((p) => Math.max(1, p - 1))}
          onNextPage={() => setPage((p) => p + 1)}
          totalLabel={`Platform Global Audit: ${data.pagination.total.toLocaleString()} entries`}
          emptyMessage="No audit events match this search."
        />
      ) : audit.error ? (
        <BcmsProblem error={audit.error} onRetry={audit.reload} />
      ) : (
        <LoadingSkeleton variant="table" rows={PAGE_SIZE} />
      )}
    </PlatformGate>
  );
}

// ---------------------------------------------------------------------------------------------
// Support & Ticket Operations
// ---------------------------------------------------------------------------------------------

/** Support tickets and sessions from BCMS (`/platform/support/tickets` and `/platform/support/sessions`). */
export function LiveSupportManagement() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const settled = useSettled(search.trim());
  const tickets = useBcms<TicketPage>(`/platform/support/tickets${query({ search: settled || undefined, page, pageSize: PAGE_SIZE })}`);
  const sessions = useBcms<{ sessions: SupportSession[] }>("/platform/support/sessions?state=active");
  const [logOpen, setLogOpen] = useState(false);
  const [detail, setDetail] = useState<Ticket | null>(null);

  const columns: DataTableColumn<Ticket>[] = [
    { id: "id", header: "Ticket ID", cell: (row) => <span className="font-mono text-[11px] font-bold">#{row.reference}</span> },
    { id: "tenant", header: "Tenant", cell: (row) => row.organisation?.name ?? "—" },
    { id: "category", header: "Issue Category", cell: (row) => <span className="text-slate-600 italic">{row.subject}</span> },
    { id: "status", header: "Status", cell: (row) => <Badge variant={TICKET_STATUS[row.status].variant}>{TICKET_STATUS[row.status].label}</Badge> },
    { id: "priority", header: "Priority", cell: (row) => <Badge variant={TICKET_PRIORITY[row.priority].variant}>{TICKET_PRIORITY[row.priority].label}</Badge> },
    {
      id: "action",
      header: "Action",
      headerClassName: "text-right",
      className: "text-right",
      cell: (row) => (
        <span className="inline-flex items-center gap-3">
          <button type="button" className="text-xs font-bold text-slate-400" onClick={() => setDetail(row)} aria-label={`View detail of ${row.reference}`}>
            View Detail
          </button>
          {isDone(row) || !row.organisation ? null : (
            <Link href={`/platform/support/access?tenant=${row.organisation.id}&ticket=${row.id}`} className="text-xs font-bold text-navy">
              Assume Access
            </Link>
          )}
        </span>
      ),
    },
  ];

  const counts = tickets.data?.counts;
  const rate = counts ? resolutionRate(counts) : null;
  return (
    <PlatformGate>
      <PageHeader
        title="Support & Ticket Operations"
        description="Centralized view of customer support requests, service tickets, and cross-tenant troubleshooting status."
        actions={
          <Button type="button" onClick={() => setLogOpen(true)}>
            <PlusIcon className="size-3.5" aria-hidden />
            Log New Ticket
          </Button>
        }
      />

      <div className="mb-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Open Tickets" value={counts ? String(counts.open) : "—"} icon={PlusIcon} />
        <StatCard label="In Progress" value={counts ? String(counts.in_progress) : "—"} deltaTone="neutral" icon={SearchIcon} iconWellClassName="bg-green-50 text-green-deep" />
        <StatCard
          label="Active Support Sessions"
          value={sessions.data ? String(sessions.data.sessions.length) : "—"}
          delta="Audited"
          icon={SearchIcon}
          iconWellClassName="bg-blue-50 text-blue-600"
        />
        <StatCard label="Resolution Rate" value={rate === null ? "—" : `${rate}%`} deltaTone="neutral" />
      </div>

      <div className="relative mb-4 max-w-xs">
        <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <Input value={search} onChange={(event) => (setSearch(event.target.value), setPage(1))} placeholder="Search tickets..." className="pl-9" aria-label="Search tickets" />
      </div>

      {tickets.data ? (
        <DataTable
          columns={columns}
          data={tickets.data.tickets}
          getRowId={(row) => row.id}
          pageIndex={tickets.data.pagination.page - 1}
          pageCount={Math.max(1, tickets.data.pagination.totalPages)}
          onPreviousPage={() => setPage((p) => Math.max(1, p - 1))}
          onNextPage={() => setPage((p) => p + 1)}
          emptyMessage="No tickets match this search."
        />
      ) : tickets.error ? (
        <BcmsProblem error={tickets.error} onRetry={tickets.reload} />
      ) : (
        <LoadingSkeleton variant="table" rows={PAGE_SIZE} />
      )}

      {logOpen ? (
        <LogTicketDialog
          onClose={() => setLogOpen(false)}
          onLogged={(ticket) => {
            toast.success("Ticket logged", { description: `#${ticket.reference}` });
            setLogOpen(false);
            tickets.reload();
          }}
        />
      ) : null}
      {detail ? (
        <TicketDialog
          ticket={detail}
          onClose={() => setDetail(null)}
          onSaved={() => {
            setDetail(null);
            tickets.reload();
          }}
        />
      ) : null}
    </PlatformGate>
  );
}

function LogTicketDialog({ onClose, onLogged }: { onClose: () => void; onLogged: (ticket: Ticket) => void }) {
  const organisations = useOrganisations();
  const [organisationId, setOrganisationId] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const chosen = organisationId || organisations?.list[0]?.id || "";

  async function submit() {
    const problems: Record<string, string> = {};
    if (!chosen) problems.organisationId = "Choose the organisation.";
    if (subject.trim().length < 3) problems.subject = "Give a subject (at least 3 characters).";
    if (description.trim().length < 10) problems.description = "Describe the problem (at least 10 characters).";
    if (Object.keys(problems).length) return setFields(problems);
    setBusy(true);
    const reply = await bcmsSend<{ ticket: Ticket }>("POST", "/platform/support/tickets", {
      organisationId: chosen,
      subject: subject.trim(),
      description: description.trim(),
      priority,
      ...(contactEmail.trim() ? { contactEmail: contactEmail.trim() } : {}),
    });
    setBusy(false);
    if (!reply.ok) {
      setFields(reply.fields);
      toast.error(reply.message);
      return;
    }
    onLogged(reply.data.ticket);
  }

  return (
    <FormDialog title="Log new ticket" submitLabel="Save ticket" busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      {organisations?.error ? <p className="text-sm text-red-600">{organisations.error}</p> : null}
      <Field label="Tenant" htmlFor="ticket-tenant" error={fields.organisationId}>
        <select id="ticket-tenant" className={formSelectClass} value={chosen} disabled={!organisations} onChange={(event) => setOrganisationId(event.target.value)}>
          {organisations ? null : <option value="">Loading tenants…</option>}
          {organisations?.list.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Issue category" htmlFor="ticket-subject" error={fields.subject}>
        <Input id="ticket-subject" value={subject} maxLength={200} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Cannot release assessment results" />
      </Field>
      <Field label="Description" htmlFor="ticket-description" error={fields.description} hint="What happened, and what the customer needs.">
        <Textarea id="ticket-description" value={description} maxLength={10000} rows={4} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Contact email (optional)" htmlFor="ticket-email" error={fields.contactEmail}>
          <Input id="ticket-email" type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} />
        </Field>
        <Field label="Priority" htmlFor="ticket-priority">
          <select id="ticket-priority" className={formSelectClass} value={priority} onChange={(event) => setPriority(event.target.value as TicketPriority)}>
            {(Object.keys(TICKET_PRIORITY) as TicketPriority[]).map((p) => (
              <option key={p} value={p}>
                {TICKET_PRIORITY[p].label}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </FormDialog>
  );
}

function TicketDialog({ ticket, onClose, onSaved }: { ticket: Ticket; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<TicketStatus>(ticket.status);
  const [priority, setPriority] = useState<TicketPriority>(ticket.priority);
  const [busy, setBusy] = useState(false);
  const changes = { ...(status !== ticket.status ? { status } : {}), ...(priority !== ticket.priority ? { priority } : {}) };

  async function submit() {
    setBusy(true);
    const reply = await bcmsSend<{ ticket: Ticket }>("PATCH", `/platform/support/tickets/${ticket.id}`, changes);
    setBusy(false);
    if (!reply.ok) return void toast.error(reply.message);
    toast.success(`#${ticket.reference} updated`);
    onSaved();
  }

  return (
    <FormDialog title={`#${ticket.reference}`} submitLabel="Save changes" busy={busy} disabled={!Object.keys(changes).length} onClose={onClose} onSubmit={() => void submit()}>
      <div className="space-y-2 text-sm text-slate-600">
        <p className="font-bold text-navy">{ticket.organisation?.name ?? "—"}</p>
        <p className="font-medium">{ticket.subject}</p>
        <p className="whitespace-pre-wrap">{ticket.description}</p>
        <p className="text-xs text-slate-400">
          Logged {atText(ticket.createdAt)}
          {ticket.createdBy?.name ? ` by ${ticket.createdBy.name}` : ""}
          {ticket.contactEmail ? ` · Contact ${ticket.contactEmail}` : ""}
          {ticket.resolvedAt ? ` · Resolved ${atText(ticket.resolvedAt)}` : ""}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Status" htmlFor="ticket-status">
          <NativeSelect id="ticket-status" value={status} onChange={(event) => setStatus(event.target.value as TicketStatus)}>
            {(Object.keys(TICKET_STATUS) as TicketStatus[]).map((s) => (
              <option key={s} value={s}>
                {TICKET_STATUS[s].label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Priority" htmlFor="ticket-detail-priority">
          <NativeSelect id="ticket-detail-priority" value={priority} onChange={(event) => setPriority(event.target.value as TicketPriority)}>
            {(Object.keys(TICKET_PRIORITY) as TicketPriority[]).map((p) => (
              <option key={p} value={p}>
                {TICKET_PRIORITY[p].label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
    </FormDialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Assumed Support Access
// ---------------------------------------------------------------------------------------------

/** Starts and ends audited support sessions in BCMS. The app does not act inside the tenant yet. */
export function LiveAssumedAccess() {
  const params = useSearchParams();
  const organisations = useOrganisations();
  const [tenantId, setTenantId] = useState(isUuid(params.get("tenant")) ? params.get("tenant")! : "");
  const chosen = tenantId || organisations?.list[0]?.id || "";
  const tickets = useBcms<TicketPage>(chosen ? `/platform/support/tickets${query({ organisationId: chosen, pageSize: 200 })}` : null);
  const sessions = useBcms<{ sessions: SupportSession[] }>("/platform/support/sessions?state=active");
  const linked = isUuid(params.get("ticket")) ? tickets.data?.tickets.find((t) => t.id === params.get("ticket")) : undefined;
  // Null until edited: then the ticket from the link fills it in once it has loaded.
  const [ticketText, setTicketText] = useState<string | null>(null);
  const ticketValue = ticketText ?? (linked ? `#${linked.reference}` : "");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!chosen) return setError("Choose a customer tenant.");
    if (reason.trim().length < 10) return setError("Give the reason for access (at least 10 characters).");
    const wanted = ticketValue.trim().replace(/^#/, "").toLowerCase();
    const ticket = wanted ? tickets.data?.tickets.find((t) => t.reference.toLowerCase() === wanted || t.id === wanted) : undefined;
    if (wanted && !ticket) return setError(`No ticket ${ticketValue.trim()} for this tenant.`);
    setError("");
    setPending(true);
    const reply = await startSupportSession({ organisationId: chosen, reason: reason.trim(), ...(ticket ? { ticketId: ticket.id } : {}) });
    setPending(false);
    if (!reply.ok) {
      setError(Object.values(reply.fields)[0] ?? reply.message);
      return;
    }
    setTicketText("");
    setReason("");
    sessions.reload();
    toast.success("Support access recorded", {
      description: `Read-only until ${timeText(reply.session.expiresAt)}. The tenant's admins have been told.`,
    });
  }

  async function end(session: SupportSession) {
    setPending(true);
    const reply = await bcmsSend<{ session: SupportSession }>("POST", `/platform/support/sessions/${session.id}/end`);
    setPending(false);
    if (!reply.ok) return void toast.error(reply.message);
    toast.success("Support session terminated");
    sessions.reload();
  }

  return (
    <PlatformGate>
      <div className="mx-auto w-full max-w-xl">
        <div className="mb-10 text-center">
          <div className="mx-auto mb-6 flex size-16 items-center justify-center rounded-2xl border border-border-slate bg-white shadow-xl">
            <ShieldUserIcon className="size-7 text-navy" aria-hidden />
          </div>
          <h1 className="mb-4 text-3xl font-bold tracking-tight text-navy">Assumed Support Access</h1>
          <p className="leading-relaxed text-slate-500">
            Platform administrators must explicitly assume access to a customer tenant for troubleshooting. All actions performed during this session are logged in the global audit trail.
          </p>
        </div>

        <form
          noValidate
          className="space-y-8 rounded-3xl border border-border-slate bg-white p-8 shadow-xl lg:p-10"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div>
            <label htmlFor="tenant" className="mb-3 block text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              1. Select Customer Tenant
            </label>
            <select id="tenant" className={tenantSelectClass} value={chosen} disabled={!organisations} onChange={(event) => (setTenantId(event.target.value), setTicketText(""))}>
              {organisations ? null : <option value="">Loading tenants…</option>}
              {organisations?.list.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.slug ? ` (${o.slug})` : ""}
                </option>
              ))}
            </select>
            {organisations?.error ? <p className="mt-2 text-xs font-medium text-error-soft-foreground">{organisations.error}</p> : null}
          </div>

          <div>
            <p className="mb-3 text-[10px] font-bold tracking-widest text-slate-400 uppercase">2. Justification & Tracking</p>
            <div className="space-y-4">
              <Input value={ticketValue} onChange={(event) => setTicketText(event.target.value)} placeholder="Service Ticket ID (e.g. #SUP-10001)" aria-label="Service ticket id" />
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="Detailed reason for access..." aria-label="Reason for access" />
            </div>
            {error ? <p className="mt-2 text-xs font-medium text-error-soft-foreground">{error}</p> : null}
          </div>

          <div className="flex items-start gap-4 rounded-2xl border border-amber-100 bg-amber-50 p-5">
            <div>
              <h2 className="mb-1 text-xs font-bold tracking-wider text-amber-900 uppercase">Privacy Notice</h2>
              <p className="text-[11px] leading-relaxed text-amber-700">
                Individual employee capability records and private skills data will be visible. Do not screenshot or export sensitive records without customer consent.
              </p>
            </div>
          </div>

          <div>
            <Button type="submit" className="h-12 w-full rounded-2xl" disabled={pending || !organisations}>
              Assume Tenant Access
            </Button>
            <p className="mt-4 text-center text-[10px] font-bold tracking-[0.2em] text-slate-400 uppercase">Session Auto-Expires in 60 Mins</p>
          </div>
        </form>

        <div className="mt-12">
          <h2 className="mb-4 ml-2 text-[10px] font-bold tracking-widest text-slate-400 uppercase">Currently Active Support Sessions</h2>
          <div className="space-y-4">
            {sessions.error ? (
              <BcmsProblem error={sessions.error} onRetry={sessions.reload} />
            ) : !sessions.data ? (
              <LoadingSkeleton variant="table" rows={2} />
            ) : sessions.data.sessions.length === 0 ? (
              <p className="text-sm text-slate-500">No support sessions are active.</p>
            ) : (
              sessions.data.sessions.map((session) => (
                <div key={session.id} className="flex items-center justify-between rounded-2xl border border-border-slate bg-white p-4 shadow-sm">
                  <div className="flex items-center gap-4">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border-slate bg-slate-100 text-[10px] font-bold text-navy" aria-hidden>
                      {initials(session.superAdmin?.name)}
                    </span>
                    <div>
                      <p className="text-xs font-bold text-navy">
                        {session.superAdmin?.name ?? "A super admin"} <span className="font-normal text-slate-400">assuming</span> {session.organisation?.name ?? "a tenant"}
                      </p>
                      <p className="mt-1 text-[9px] text-slate-400 uppercase">
                        {session.access === "full" ? "Full access" : "Read-only"} · Expires {timeText(session.expiresAt)}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">{session.reason}</p>
                    </div>
                  </div>
                  <button type="button" className="text-[10px] font-bold text-red-500 uppercase" disabled={pending} onClick={() => void end(session)}>
                    Force Termination
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </PlatformGate>
  );
}
