import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useSetActiveSite } from '@/api/sites'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createStockTransferSwitchSiteAction } from '@/features/actions/stock-transfer-actions'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

interface SiteSwitchHintProps {
  transferId: string
  transferNumber: string
  message: string
  siteId: string
  siteName: string | null
}

/** Warning text plus a button that switches the active site and stays on the page. */
export function SiteSwitchHint({ transferId, transferNumber, message, siteId, siteName }: SiteSwitchHintProps) {
  const { t } = useTranslation(['inventory'])
  const access = useAccess()
  const switchSite = useSetActiveSite()
  const action = useMemo(() => createStockTransferSwitchSiteAction(t, siteName), [t, siteName])
  const record = useMemo(() => ({ id: transferId, siteId, siteName }), [transferId, siteId, siteName])
  const mutateSite = switchSite.mutateAsync
  const runContext = useMemo(
    () => ({
      switchSite: (id: string) => {
        mutateSite(id).catch((error: unknown) => {
          toast.error(shellSwitchSiteFailedMessage(error))
        })
      },
    }),
    [mutateSite],
  )
  const actions = useMemo(() => [action], [action])
  // Cmd+K offers the same switch while the hint is on screen.
  usePublishCurrentRecordActions('stock_transfer', record, actions, runContext, access, transferNumber)

  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
      <p className="text-sm text-warning">{message}</p>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        className="min-h-11"
        loading={switchSite.isPending}
      />
    </div>
  )
}
