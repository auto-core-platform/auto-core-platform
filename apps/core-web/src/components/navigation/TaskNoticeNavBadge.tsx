import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useStaffTaskNotices } from '@/api/staff-tasks'
import { Badge } from '@/components/ui/badge'

/** In-app notice of new task assignments on the dashboard entry. Hidden at zero and without the right. */
export function TaskNoticeNavBadge() {
  const { t } = useTranslation('nav')
  const canRead = can(useAccess(), 'task.read')
  // Notices are read per site; a session without one would only get a 422 (AUT-3224).
  const hasNoSite = useAuthSession().data?.activeSiteId === null
  const { data } = useStaffTaskNotices(canRead && !hasNoSite)
  const count = data?.unread ?? 0
  if (!canRead || count === 0) return null
  return (
    <Badge
      variant="secondary"
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t('aria.newTasks', { count })}
      data-testid="staff-task-notice-count"
    >
      {count}
    </Badge>
  )
}
