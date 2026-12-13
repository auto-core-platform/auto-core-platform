import { AlertTriangle, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can, type Access } from '@/access/access'
import { useOnlineBookingSettings } from '@/api/online-booking'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'

export function BookingRequestsLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border p-6 text-sm">
      <p className="flex items-center gap-2 text-destructive">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t('bookingRequests.loadFailed')}
      </p>
      <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
        {tCommon('actions.retry')}
      </Button>
    </div>
  )
}

export function BookingRequestsEmpty({ access, onShowHistory }: { access: Access; onShowHistory: () => void }) {
  const { t } = useTranslation('workshop')
  const canReadSettings = can(access, 'online_booking.settings.read')
  const settings = useOnlineBookingSettings({ enabled: canReadSettings })
  const slug = canReadSettings ? settings.data?.publicSlug : null
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/book/${slug}`)
      toast.success(t('bookingRequests.linkCopied'))
    } catch {
      toast.error(t('bookingRequests.linkCopyFailed'))
    }
  }
  return (
    <Empty className="rounded-xl border">
      <EmptyDescription>{t('bookingRequests.empty')}</EmptyDescription>
      <div className="flex flex-wrap justify-center gap-2">
        {slug ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void copyLink()}>
            <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('bookingRequests.copyLink')}
          </Button>
        ) : null}
        <Button type="button" variant="link" className="min-h-11" onClick={onShowHistory}>
          {t('bookingRequests.viewHistory')}
        </Button>
      </div>
    </Empty>
  )
}
