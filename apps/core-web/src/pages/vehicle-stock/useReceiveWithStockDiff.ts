import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReceiveVehiclePurchase } from '@/api/vehicle-stock'
import { getErrorMessage } from '@/lib/error-utils'
import { readStockDataWarning, type StockDataWarning } from './stock-data-warning'

/** Receives a purchase; a "known vehicle differs" refusal opens the confirmation instead of failing. */
export function useReceiveWithStockDiff(
  purchaseId: string,
  onVinInStock?: (error: unknown) => boolean,
  signedCopyMissing = false,
) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const receivePurchase = useReceiveVehiclePurchase()
  const [stockWarning, setStockWarning] = useState<StockDataWarning | null>(null)

  const receive = useCallback(
    async (targetId = purchaseId, confirmStockDataOverwrite = false) => {
      if (!targetId) return
      try {
        const received = await receivePurchase.mutateAsync({ id: targetId, confirmStockDataOverwrite })
        setStockWarning(null)
        toast.success(t('purchase.receivedSuccess'))
        if (signedCopyMissing) toast.warning(t('purchaseContract.signed.receivedWithout'))
        if (received.vehicle_id) {
          navigate(`/vehicle-stock/${received.vehicle_id}`)
        }
      } catch (error) {
        const warning = readStockDataWarning(error)
        if (warning) {
          setStockWarning(warning)
          return
        }
        if (onVinInStock?.(error)) return
        toast.error(getErrorMessage(error, t('purchase.receiveFailed')))
      }
    },
    [navigate, onVinInStock, purchaseId, receivePurchase, signedCopyMissing, t],
  )

  return { receive, stockWarning, dismissStockWarning: () => setStockWarning(null) }
}
