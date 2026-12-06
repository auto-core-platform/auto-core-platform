import { can, type Access } from '@/access/access'

/** Open items of the receivables ledger: the catalogue's read permission. */
export function canReadReceivables(access: Access | null | undefined): boolean {
  return can(access, 'finance.receivables.read')
}
