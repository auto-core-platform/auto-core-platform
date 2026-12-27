import { useTranslation } from 'react-i18next'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'

/** AUT-3198: says at once that there is no network; bookings are refused, notes and files follow later. */
export function MechanicOfflineNotice() {
  const { t } = useTranslation('common')
  const online = useOnlineStatus()

  if (online) return null

  return (
    <p role="status" className="mt-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-1.5 text-center text-sm font-medium text-warning">
      {t('shell.offline')}
    </p>
  )
}
