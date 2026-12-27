import { useTranslation } from 'react-i18next'
import { useMatch } from 'react-router-dom'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'

/**
 * AUT-3198: says at once that there is no network. Only the open task page sends notes and photos later, so only
 * there the strip says so.
 */
export function MechanicOfflineNotice() {
  const { t } = useTranslation('common')
  const online = useOnlineStatus()
  const onTaskPage = useMatch(MECHANIC_ROUTE_PATHS.taskDetail) !== null

  if (online) return null

  return (
    <p role="status" className="mt-2 rounded-md border border-warning bg-card px-3 py-1.5 text-center text-sm font-medium text-warning">
      {onTaskPage ? t('shell.offlineTask') : t('shell.offline')}
    </p>
  )
}
