import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'

/** AUT-3875: estimate (KVA) state of a pick queue row or order. */
export function PickApprovalBadge({ approval }: { approval: 'WAITING' | 'DECLINED' }) {
  const { t } = useTranslation('workshop')
  return approval === 'DECLINED' ? (
    <StatusBadge status='DECLINED' label={t('pick.queue.approval.declined')} />
  ) : (
    <StatusBadge status='WAITING' label={t('pick.queue.approval.waiting')} />
  )
}
