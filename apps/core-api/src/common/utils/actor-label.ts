/** A user as history views read them: names only, no e-mail address. */
export interface ActorLabelUser {
  firstName: string | null;
  lastName: string | null;
  employees?: readonly { tenant_id: string; name: string }[] | null;
}

/**
 * Display name of the person behind a history entry (AUT-2558): employee name of the tenant, else first and last
 * name, else `null`. Never the e-mail address; callers show a neutral fallback for `null`.
 */
export function resolveActorLabel(
  user: ActorLabelUser | null | undefined,
  tenantId: string,
): string | null {
  if (!user) return null;
  const employeeName = user.employees
    ?.find((employee) => employee.tenant_id === tenantId)
    ?.name.trim();
  if (employeeName) return employeeName;
  const full = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(' ')
    .trim();
  return full || null;
}
