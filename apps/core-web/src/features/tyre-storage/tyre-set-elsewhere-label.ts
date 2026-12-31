import type { TyreSetElsewhereRow } from '@/api/tyre-storage-elsewhere'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'

/** "Winterreifen Octavia, RL-A · 02"; a set that is not in storage shows its status instead of a rack. */
export function elsewhereSetLabel(row: TyreSetElsewhereRow): string {
  const rack = [row.locationCode, row.binLabel].filter(Boolean).join(' · ')
  const where = row.status === 'IN_STORAGE' ? rack : formatTyreSetStatusLabel(row.status)
  return [row.label, where].filter(Boolean).join(', ')
}
