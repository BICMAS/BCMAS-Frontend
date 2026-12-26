import { cookies } from "next/headers";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import type { OrgMetric, OrgOverviewData, ProfileDistributionBar } from "@/features/organisation/types";
import { bcmsApiConfig, getCurrentUser, getOrgOverview, type BcmsOrgOverview } from "@/lib/bcms-api";

const NUMBER = new Intl.NumberFormat("en-GB");

/** BCMS's overview in the shape the overview page shows. Industry and country show once the admin sets them. */
export function overviewDataFrom(overview: BcmsOrgOverview, organisationName: string): OrgOverviewData {
  const { totals } = overview;
  const metrics: OrgMetric[] = [
    { id: "departments", label: "Total Departments", value: NUMBER.format(totals.departments), icon: "sitemap", href: "/org/departments" },
    { id: "roles", label: "Total Defined Roles", value: NUMBER.format(totals.roles), icon: "badge", href: "/roles" },
    {
      id: "approved",
      label: "Approved Role Skills Profile",
      value: NUMBER.format(totals.approvedProfiles),
      tone: "success",
      icon: "check",
      href: "/roles?status=approved,published",
    },
    {
      id: "pending",
      label: "Roles Profile Awaiting Approval",
      value: NUMBER.format(totals.awaitingApproval),
      tone: "warning",
      icon: "clock",
      href: "/roles?status=awaiting_review",
    },
    { id: "employees", label: "Total Workforce", value: NUMBER.format(totals.workforce), icon: "users", href: "/employees" },
  ];
  const tallest = Math.max(1, ...overview.profileDistribution.map((d) => d.approved + d.pending + d.draft));
  const distribution: ProfileDistributionBar[] = overview.profileDistribution.map((d) => {
    const dominant = d.approved >= d.pending && d.approved >= d.draft ? "approved" : d.pending >= d.draft ? "pending" : "draft";
    return {
      department: d.name,
      shortLabel: d.label,
      approved: d.approved,
      pending: d.pending,
      draft: d.draft,
      dominant,
      heightPercent: Math.round(((d.approved + d.pending + d.draft) / tallest) * 100),
    };
  });
  return {
    organisationName,
    industry: overview.organisation.industry ?? "",
    country: overview.organisation.countryName ?? overview.organisation.country ?? "",
    metrics,
    distribution,
    structureHealth: [
      { id: "approved-profiles", label: "Roles with Approved Profiles", percent: overview.structureHealth.approvedProfilesPercent, tone: "lime" },
      { id: "employee-mapping", label: "Employee-Role Mapping", percent: overview.structureHealth.employeeRoleMappingPercent, tone: "deep" },
    ],
  };
}

export type LoadedOverview = { ok: true; data: OrgOverviewData } | { ok: false; status: number; message: string };

/**
 * The organisation overview from BCMS (`GET /api/v1/org/overview`) when the app signs in live, or null
 * when it does not, so the caller uses the sample organisation.
 */
export async function loadLiveOrgOverview(): Promise<LoadedOverview | null> {
  if (!liveAuthEnabled()) return null;
  const config = bcmsApiConfig();
  if (!config.baseUrl) return null;
  const token = (await cookies()).get(config.sessionCookie)?.value;
  if (!token) return { ok: false, status: 401, message: "Sign in with BCMS to continue." };
  const [overview, me] = await Promise.all([getOrgOverview(config, token), getCurrentUser(config, token)]);
  if (!overview.ok) return { ok: false, status: overview.status, message: overview.message };
  const name = me.ok && me.user.organisationName !== "Your organisation" ? me.user.organisationName : "Organisation Overview";
  return { ok: true, data: overviewDataFrom(overview.overview, name) };
}
