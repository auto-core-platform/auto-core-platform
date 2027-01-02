/**
 * Decisions the backend still takes from the legacy role inside its services (customer block, ADR-0034 1c),
 * so no catalogue permission exists yet. They live here so no other file names a role; they go with the ids.
 */
export function isLegacyOwner(role: string | null | undefined): boolean {
  return role === 'OWNER'
}

export function canEditCustomerBlock(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** AUT-4588: owner and admin may issue without the payer's numbers; the API checks the same roles. */
export function canOverridePayerReferences(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** Working time limits are company settings: the API lets only owner and admin read and change them. */
export function canManageAttendanceRules(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}
