/** The user fields a readable name needs, scoped to one tenant. The employee record carries a name when the user account has none. */
export function personNameUserSelect(tenantId: string) {
  return {
    firstName: true,
    lastName: true,
    email: true,
    employees: {
      where: { tenant_id: tenantId },
      select: { name: true, tenant_id: true },
    },
  } as const;
}

/** @deprecated Prefer `personNameUserSelect(tenantId)` so nested employee reads are filtered by tenant. */
export const PERSON_NAME_USER_SELECT = {
  firstName: true,
  lastName: true,
  email: true,
  employees: { select: { name: true, tenant_id: true } },
} as const;

type PersonNameUser = {
  firstName: string | null;
  lastName: string | null;
  email: string;
  employees?: Array<{ name: string; tenant_id: string }>;
};

/**
 * Name of a staff member within one tenant: the account name, else the employee record of that tenant.
 * The email address is the last resort, so that the person stays identifiable.
 */
export function personName(user: PersonNameUser, tenantId: string): string {
  const account = [user.firstName, user.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  const employee = user.employees?.find((row) => row.tenant_id === tenantId);
  return account || employee?.name.trim() || user.email;
}
