import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { usePendingLeave } from '@/api/hr'
import { Badge } from '@/components/ui/badge'

/** Open leave requests count for managers with `hr.leave.decide`. Hidden at zero and for other roles. */
export function LeavePendingNavBadge() {
  const { t } = useTranslation('nav')
  const canDecide = can(useAccess(), 'hr.leave.decide')
  const { data } = usePendingLeave(canDecide)
  const count = data?.length ?? 0
  if (!canDecide || count === 0) return null
  return (
    <Badge
      variant="secondary"
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t('aria.leavePendingRequests', { count })}
      data-testid="hr-leave-pending-count"
    >
      {count}
    </Badge>
  )
}
