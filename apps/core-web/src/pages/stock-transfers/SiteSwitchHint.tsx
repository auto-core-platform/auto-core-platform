import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useSetActiveSite } from '@/api/sites'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createStockTransferSwitchSiteAction } from '@/features/actions/stock-transfer-actions'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

interface SiteSwitchHintProps {
  message: string
  siteId: string
  siteName: string | null
}

/** Warning text plus a button that switches the active site and stays on the page. */
export function SiteSwitchHint({ message, siteId, siteName }: SiteSwitchHintProps) {
  const { t } = useTranslation(['inventory'])
  const access = useAccess()
  const switchSite = useSetActiveSite()
  const action = useMemo(() => createStockTransferSwitchSiteAction(t), [t])

  const runContext = {
    switchSite: (id: string) => {
      switchSite.mutateAsync(id).catch((error: unknown) => {
        toast.error(shellSwitchSiteFailedMessage(error))
      })
    },
  }

  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
      <p className="text-sm text-warning">{message}</p>
      <RegistryActionButton
        action={action}
        record={{ siteId, siteName }}
        runContext={runContext}
        access={access}
        className="min-h-11"
        loading={switchSite.isPending}
        label={
          siteName
            ? t('inventory:stockTransfers.detail.switchSiteAction', { site: siteName })
            : undefined
        }
      />
    </div>
  )
}
