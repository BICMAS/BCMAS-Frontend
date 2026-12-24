import { z } from "zod";

export const createDepartmentSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Department name is required")
    .max(80, "Keep the name under 80 characters"),
  shortName: z.string().trim().max(40, "Keep the short name under 40 characters"),
  tagCore: z.boolean(),
  /** The department it sits under; "" for the top level. BCMS departments only. */
  parentId: z.string(),
});

export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;
