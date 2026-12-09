import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReceiveVehiclePurchase } from '@/api/vehicle-stock'
import { getErrorMessage } from '@/lib/error-utils'
import { readStockDataDiffs, type StockDataDiff } from './StockDataDiffDialog'

/** Receives a purchase; a "known vehicle differs" refusal opens the confirmation instead of failing. */
export function useReceiveWithStockDiff(purchaseId: string, onVinInStock?: (error: unknown) => boolean) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const receivePurchase = useReceiveVehiclePurchase()
  const [stockDiffs, setStockDiffs] = useState<StockDataDiff[] | null>(null)

  const receive = useCallback(
    async (targetId = purchaseId, confirmStockDataOverwrite = false) => {
      if (!targetId) return
      try {
        const received = await receivePurchase.mutateAsync({ id: targetId, confirmStockDataOverwrite })
        setStockDiffs(null)
        toast.success(t('purchase.receivedSuccess'))
        if (received.vehicle_id) {
          navigate(`/vehicle-stock/${received.vehicle_id}`)
        }
      } catch (error) {
        const diffs = readStockDataDiffs(error)
        if (diffs) {
          setStockDiffs(diffs)
          return
        }
        if (onVinInStock?.(error)) return
        toast.error(getErrorMessage(error, t('purchase.receiveFailed')))
      }
    },
    [navigate, onVinInStock, purchaseId, receivePurchase, t],
  )

  return { receive, stockDiffs, dismissStockDiffs: () => setStockDiffs(null) }
}
