import { formatQuantityInput } from '@/lib/format'
import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { partsShortageKeys } from '@/api/parts-requisitions'
import { useCreateStockTransfer } from '@/api/stock-transfers'
import type { PartsShortage } from '@/api/types'
import type { StockTransferCreatePrefill } from '@/pages/stock-transfers/useStockTransferCreateForm'
import type { StockTransferCreateRequest } from '@/pages/stock-transfers/useStockTransferPendingCreate'
import { getErrorMessage } from '@/lib/error-utils'
import { transferNeededBy } from './shortage-groups'

export type ShortageSourceSite = PartsShortage['otherSiteStock'][number]
export type ShortageTransferTarget = { shortage: PartsShortage; site: ShortageSourceSite }
export type StartShortageTransfer = (shortage: PartsShortage, site: ShortageSourceSite) => void

/** Every line with a site that has the part, as offered in Cmd+K. */
export function transferTargets(shortages: PartsShortage[]) {
  return shortages.flatMap((shortage) =>
    shortage.otherSiteStock.map((site) => ({
      key: `${shortage.workshopTaskLineItemId}.${site.siteId}`,
      shortage,
      site,
    })),
  )
}

/** Part, missing quantity, workshop order and appointment of a shortage line as start values of the request. */
export function shortageTransferPrefill({ shortage, site }: ShortageTransferTarget): StockTransferCreatePrefill {
  return {
    fromSiteId: site.siteId,
    part: {
      id: shortage.catalogItemId ?? '',
      sku: shortage.itemNo,
      name: shortage.description,
      unit: shortage.catalogItemUnit ?? undefined,
    },
    quantity: formatQuantityInput(shortage.shortageQuantity),
    context: { note: '', neededBy: transferNeededBy(shortage.scheduledStartAt), workshopOrderId: shortage.workshopOrderId },
    workshopOrder: { id: shortage.workshopOrderId, number: shortage.workshopOrderNumber },
  }
}

/** The line and source site whose transfer dialog is open. */
export function useShortageTransferTarget() {
  const [target, setTarget] = useState<ShortageTransferTarget | null>(null)
  const startTransfer = useCallback<StartShortageTransfer>((shortage, site) => setTarget({ shortage, site }), [])
  const closeTransfer = useCallback(() => setTarget(null), [])
  return { target, startTransfer, closeTransfer }
}

/** Sends the request and stays on the queue, which then lists the open transfer on the line. */
export function useRequestShortageTransfer() {
  const { t } = useTranslation('finance')
  const queryClient = useQueryClient()
  const createTransfer = useCreateStockTransfer()
  return async ({ fromSiteId, toSiteId, lines, note, neededBy, workshopOrderId }: StockTransferCreateRequest) => {
    try {
      const created = await createTransfer.mutateAsync({ fromSiteId, toSiteId, lines, note, neededBy, workshopOrderId })
      toast.success(t('shortages.transferRequested', { number: created.transferNumber }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('shortages.transferFailed')))
    } finally {
      void queryClient.invalidateQueries({ queryKey: partsShortageKeys.all })
    }
  }
}
