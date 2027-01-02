import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReceiveVehiclePurchase, type VehiclePurchase } from '@/api/vehicle-stock'
import { getErrorMessage } from '@/lib/error-utils'
import { readStockDataWarning, type StockDataWarning } from './stock-data-warning'
import { useSignedCopyMissing } from './use-signed-copy-missing'
import { toastSaved } from '@/components/custom-fields/cleared-fields'

/** Receives a purchase; a "known vehicle differs" refusal opens the confirmation instead of failing. */
export function useReceiveWithStockDiff(
  purchaseId: string,
  onVinInStock?: (error: unknown) => boolean,
  purchase?: VehiclePurchase,
  /** Parties of the known car that stay; all others end with the intake. */
  keepPartyIds: string[] = [],
) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const receivePurchase = useReceiveVehiclePurchase()
  const signedCopyMissing = useSignedCopyMissing(purchase)
  const [stockWarning, setStockWarning] = useState<StockDataWarning | null>(null)

  const receive = useCallback(
    async (targetId = purchaseId, confirmStockDataOverwrite = false) => {
      if (!targetId) return
      try {
        const received = await receivePurchase.mutateAsync({
          id: targetId,
          confirmStockDataOverwrite,
          ...(keepPartyIds.length > 0 && { keepPartyIds }),
        })
        setStockWarning(null)
        toastSaved(t('purchase.receivedSuccess'), received.cleared_custom_fields)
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
    [keepPartyIds, navigate, onVinInStock, purchaseId, receivePurchase, signedCopyMissing, t],
  )

  return { receive, stockWarning, signedCopyMissing, dismissStockWarning: () => setStockWarning(null) }
}
