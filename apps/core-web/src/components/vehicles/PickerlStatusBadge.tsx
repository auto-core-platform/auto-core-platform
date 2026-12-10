import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatPickerlStatusLabel } from '@/lib/i18n/enum-labels'

/** Pickerl status badge: its own labels (OVERDUE reads "Abgelaufen"), re-rendered on language change. */
export function PickerlStatusBadge({ status }: { status: string }) {
  useTranslation('enums')
  return <StatusBadge status={status} label={formatPickerlStatusLabel(status)} />
}
