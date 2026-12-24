import { can, type Access } from '@/access/access'

/** The imported legacy open items: the catalogue's read permission. */
export function canReadLegacyOpenItems(access: Access | null | undefined): boolean {
  return can(access, 'legacy_open_item.read')
}

/** Closing a legal entity's legacy stock (owner and admin). */
export function canCloseLegacyOpenItems(access: Access | null | undefined): boolean {
  return can(access, 'legacy_open_item.close')
}

/** Only the amount-free overdue hint: every role with customer access, without the items themselves. */
export function canSeeLegacyOverdueFlag(access: Access | null | undefined): boolean {
  return can(access, 'legacy_open_item.flag.read') && !canReadLegacyOpenItems(access)
}
