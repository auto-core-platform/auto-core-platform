import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAddVehiclePurchasePrice, type VehiclePurchase } from '@/api/vehicle-stock'
import { Badge } from '@/components/ui/badge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createVehiclePurchaseAddPriceAction,
  type VehiclePurchasePriceContext,
} from '@/features/actions/vehicle-purchase-price-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { AddPurchasePriceDialog } from './AddPurchasePriceDialog'

/** A received car without a price; without cost rights the price is not sent at all. */
function priceIsMissing(purchase: VehiclePurchase): boolean {
  return purchase.status === 'RECEIVED' && purchase.purchase_price !== undefined && Number(purchase.purchase_price) === 0
}

function AddPrice({ purchaseId }: { purchaseId: string }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const add = useAddVehiclePurchasePrice()
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createVehiclePurchaseAddPriceAction(t), [t])
  const record = useMemo(() => ({ id: purchaseId }), [purchaseId])
  const runContext = useMemo<VehiclePurchasePriceContext>(() => ({ openDialog: () => setOpen(true) }), [])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, t('purchase.title'))

  if (!can(access, 'vehicle_purchase.receive')) return null

  const submit = async (purchasePrice: number) => {
    try {
      await add.mutateAsync({ id: purchaseId, purchasePrice })
      setOpen(false)
      toast.success(t('purchase.opening.priceSaved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('purchase.opening.priceFailed')))
    }
  }

  return (
    <>
      <RegistryActionButton action={action} record={record} runContext={runContext} access={access} className="min-h-11" />
      <AddPurchasePriceDialog open={open} pending={add.isPending} onOpenChange={setOpen} onSubmit={(price) => void submit(price)} />
    </>
  )
}

/** "Anfangsbestand": the import an opening car came from, and what is still missing (AUT-4384). */
export function PurchaseOpeningSection({ purchase }: { purchase: VehiclePurchase | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (purchase?.acquisition_kind !== 'OPENING_BALANCE') return null
  const imported = purchase.opening_import
  const sellerUnknown = !purchase.vendor_id && !purchase.customer_id
  const missingPrice = priceIsMissing(purchase)

  return (
    <section className="mt-4 space-y-2 rounded-md border p-3 text-sm" data-testid="purchase-opening">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">{t('purchase.opening.badge')}</Badge>
        {sellerUnknown ? <Badge variant="secondary">{t('purchase.opening.sellerUnknown')}</Badge> : null}
        {missingPrice ? <Badge variant="destructive">{t('purchase.opening.priceMissing')}</Badge> : null}
      </div>
      {imported ? (
        <Link to="/settings/data-import" className="inline-flex min-h-11 items-center break-all underline underline-offset-2">
          {t('purchase.opening.importedFrom', {
            file: imported.file_name,
            date: formatDate(imported.applied_at),
          })}
        </Link>
      ) : null}
      {missingPrice ? <div><AddPrice purchaseId={purchase.id} /></div> : null}
    </section>
  )
}
