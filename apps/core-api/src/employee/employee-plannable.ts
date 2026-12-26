import { EmployeeRole, type Prisma } from '@prisma/client';

/** AUT-3066: without an explicit setting, only mechanics are plannable in the workshop. */
export function defaultPlannable(role: EmployeeRole): boolean {
  return role === EmployeeRole.MECHANIC;
}

export function isPlannable(employee: {
  role: EmployeeRole;
  plannable?: boolean | null;
}): boolean {
  return employee.plannable ?? defaultPlannable(employee.role);
}

/** Query form of `isPlannable`; spread it next to `tenant_id`. */
export const PLANNABLE_WHERE = {
  OR: [{ plannable: true }, { plannable: null, role: EmployeeRole.MECHANIC }],
} satisfies Prisma.EmployeeWhereInput;

/** A role change that changes the default drops the stored setting, unless one is sent along. */
export function plannableChange(
  existing: { role: EmployeeRole },
  dto: { role?: EmployeeRole; plannable?: boolean },
): { plannable?: boolean | null } {
  if (dto.plannable !== undefined) return { plannable: dto.plannable };
  const resets =
    dto.role !== undefined &&
    defaultPlannable(dto.role) !== defaultPlannable(existing.role);
  return resets ? { plannable: null } : {};
}

/** True when an update takes a plannable employee off the board. */
export function leavesPlanning(
  existing: { role: EmployeeRole; plannable?: boolean | null },
  dto: { role?: EmployeeRole; plannable?: boolean },
): boolean {
  const next = {
    ...existing,
    ...plannableChange(existing, dto),
    role: dto.role ?? existing.role,
  };
  return isPlannable(existing) && !isPlannable(next);
}
