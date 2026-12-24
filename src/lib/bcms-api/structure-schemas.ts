import { z } from "zod";

/** Bodies of this app's department and job-role routes, in the shape BCMS takes. */
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const notEmpty = (body: object) => Object.keys(body).length > 0;

const department = z
  .object({
    name: z.string().trim().min(2).max(80),
    shortName: z.string().trim().min(1).max(40).nullable().optional(),
    isCore: z.boolean().optional(),
    parentId: id.nullable().optional(),
  })
  .strict();
export const departmentBody = department;
export const departmentPatch = department.partial().refine(notEmpty, "Nothing to change.");

const jobRole = z
  .object({ title: z.string().trim().min(2).max(200), departmentId: id, overview: z.string().trim().max(5000) })
  .strict();
export const jobRoleBody = jobRole;
export const jobRolePatch = jobRole.partial().extend({ isActive: z.boolean().optional() }).refine(notEmpty, "Nothing to change.");
