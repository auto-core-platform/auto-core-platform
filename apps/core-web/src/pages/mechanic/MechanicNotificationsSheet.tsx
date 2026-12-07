import { useTranslation } from 'react-i18next'

import { NotificationsSettingsTab } from '@/components/settings/notifications/NotificationsSettingsTab'
import { PageLoader } from '@/components/ui/PageLoader'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'

/** Mechanic queue: enable push on this device and pick events such as "estimate approved" (AUT-2212). */
export function MechanicNotificationsSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const { status, retry } = useLazyNamespaceBundleReady(['settings'])
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{t('mechanic.queue.notifications')}</SheetTitle>
        </SheetHeader>
        {status === 'loading' ? <PageLoader /> : null}
        {status === 'failed' ? <LocaleBundleLoadFailed onRetry={retry} /> : null}
        {status === 'ready' ? <NotificationsSettingsTab /> : null}
      </SheetContent>
    </Sheet>
  )
}
