"use client";

import Link from "next/link";

import { Loaded, MappingBadge } from "@/components/bcms/parts";
import { useBcms } from "@/lib/bcms-client/hooks";
import type { EmployeeList } from "@/lib/bcms-client/types";

/** The people mapped to a BCMS job role (GET /employees?jobRoleId=). */
export function LiveRoleEmployees({ roleId }: { roleId: string }) {
  const list = useBcms<EmployeeList>(`/employees?jobRoleId=${roleId}&pageSize=200`);
  return (
    <Loaded resource={list}>
      {({ employees, total }) =>
        employees.length === 0 ? (
          <p className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-500">Nobody is mapped to this role yet.</p>
        ) : (
          <div className="rounded-xl border border-border-slate bg-white p-6">
            <ul className="divide-y divide-border-slate text-sm">
              {employees.map((e) => (
                <li key={e.id} className="flex items-center justify-between py-3">
                  <Link href={`/employees/${e.id}`} className="font-bold text-navy hover:underline">
                    {e.fullName}
                  </Link>
                  <MappingBadge status={e.mappingStatus} />
                </li>
              ))}
            </ul>
            {total > employees.length ? <p className="mt-3 text-xs text-slate-500">Showing {employees.length} of {total}.</p> : null}
          </div>
        )
      }
    </Loaded>
  );
}
