import { useTranslation } from 'react-i18next'

import type { LeaveRequest } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'

/** Status badge of a leave booking; an open request reads "Beantragt" (the shared label is "Angefragt"). */
export function LeaveStatusBadge({ status, className }: { status: LeaveRequest['status']; className?: string }) {
  const { t } = useTranslation('hr')
  return (
    <StatusBadge
      status={status}
      label={status === 'REQUESTED' ? t('leave.status.REQUESTED') : undefined}
      className={className}
    />
  )
}
