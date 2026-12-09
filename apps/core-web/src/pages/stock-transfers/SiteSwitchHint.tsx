import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetActiveSite } from '@/api/sites'
import { Button } from '@/components/ui/button'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

interface SiteSwitchHintProps {
  message: string
  siteId: string
  siteName: string | null
}

/** Warning text plus a button that switches the active site and stays on the page. */
export function SiteSwitchHint({ message, siteId, siteName }: SiteSwitchHintProps) {
  const { t } = useTranslation(['inventory'])
  const switchSite = useSetActiveSite()

  const onSwitch = () => {
    switchSite.mutateAsync(siteId).catch((error: unknown) => {
      toast.error(shellSwitchSiteFailedMessage(error))
    })
  }

  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
      <p className="text-sm text-warning">{message}</p>
      <Button type="button" variant="outline" className="min-h-11" disabled={switchSite.isPending} onClick={onSwitch}>
        {siteName
          ? t('inventory:stockTransfers.detail.switchSiteAction', { site: siteName })
          : t('inventory:stockTransfers.detail.switchSiteActionFallback')}
      </Button>
    </div>
  )
}
