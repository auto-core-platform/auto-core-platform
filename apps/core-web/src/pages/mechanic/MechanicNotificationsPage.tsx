import { useTranslation } from 'react-i18next'

import { PushDeviceCard } from '@/components/settings/notifications/PushDeviceCard'
import { PushPreferencesCard } from '@/components/settings/notifications/PushPreferencesCard'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { PageLoader } from '@/components/ui/PageLoader'

function MechanicNotificationsContent() {
  const { t } = useTranslation('settings')
  return (
    <div className="mx-auto w-full max-w-lg space-y-4 px-4 py-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{t('notifications.mechanic.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('notifications.mechanic.description')}</p>
      </div>
      <PushDeviceCard />
      <PushPreferencesCard />
    </div>
  )
}

/** Mechanic shell: enable push on this device and pick events such as "estimate approved" (AUT-2212). */
export default function MechanicNotificationsPage() {
  const { status, retry } = useLazyNamespaceBundleReady(['settings'])
  if (status === 'loading') return <PageLoader />
  if (status === 'failed') return <LocaleBundleLoadFailed onRetry={retry} />
  return <MechanicNotificationsContent />
}
