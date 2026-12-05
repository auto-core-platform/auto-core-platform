/** Roles that may read the imported legacy open items (matches the API permission). */
export const LEGACY_OPEN_ITEM_ROLES = ['OWNER', 'ADMIN', 'ACCOUNTING'] as const

export function canReadLegacyOpenItems(activeRole?: string | null): boolean {
  return LEGACY_OPEN_ITEM_ROLES.some((role) => role === activeRole)
}
