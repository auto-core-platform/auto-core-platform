import { can, type Access } from '@/access/access'

/** The imported legacy open items: the catalogue's read permission. */
export function canReadLegacyOpenItems(access: Access | null | undefined): boolean {
  return can(access, 'legacy_open_item.read')
}
