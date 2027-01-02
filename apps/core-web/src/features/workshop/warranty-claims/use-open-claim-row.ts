import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetActiveSite } from '@/api/sites'
import type { WarrantyClaimOverviewRow } from '@/api/warranty-claim-overview'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { getErrorMessage } from '@/lib/error-utils'

export function warrantyClaimHref(row: Pick<WarrantyClaimOverviewRow, 'id' | 'workshopOrderId'>): string {
  return `/workshop/orders/${row.workshopOrderId}/garantie-kulanz?${WARRANTY_CLAIM_SEARCH_PARAM}=${row.id}`
}

/** Opens a claim. The claim page reads the active site only, so another site is switched to after a confirmation. */
export function useOpenClaimRow() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const setActiveSite = useSetActiveSite()
  const [switchRow, setSwitchRow] = useState<WarrantyClaimOverviewRow | null>(null)

  const open = useCallback(
    (row: WarrantyClaimOverviewRow) => {
      if (row.isActiveSite) navigate(warrantyClaimHref(row))
      else setSwitchRow(row)
    },
    [navigate],
  )
  const confirm = (row: WarrantyClaimOverviewRow) => {
    setActiveSite
      .mutateAsync(row.siteId)
      .then(() => {
        setSwitchRow(null)
        navigate(warrantyClaimHref(row))
      })
      .catch((error: unknown) => toast.error(getErrorMessage(error, t('warrantyOverview.switchSite.failed'))))
  }

  return { open, switchRow, pending: setActiveSite.isPending, confirm, cancel: () => setSwitchRow(null) }
}
