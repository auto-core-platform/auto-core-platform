import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RequisitionOrderError, useOrderShortages } from '@/api/parts-requisitions'
import type { Vendor } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { getErrorMessage } from '@/lib/error-utils'
import { formatQuantity } from '@/lib/format'
import { pendingKey, type PendingRequisition } from './pending-requisitions'
import { VendorPicker } from './ShortageGroupCard'
import { vendorsForBrands } from './shortage-groups'

const TERMINAL_STATUSES: ReadonlySet<number> = new Set([409, 422])

/** A raised requisition whose order failed: only the vendor can change, the lines and costs are as raised. */
export function PendingRequisitionCard({
  pending,
  vendors,
  vendorsLoaded,
  onDone,
}: {
  pending: PendingRequisition
  vendors: Vendor[]
  vendorsLoaded: boolean
  onDone: (key: string) => void
}) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const order = useOrderShortages()
  const [vendorId, setVendorId] = useState('')
  const brandVendors = vendorsForBrands(vendors, Array.isArray(pending.articleBrandIds) ? pending.articleBrandIds : [])

  const retry = () =>
    order.mutate(
      {
        vehicleMakeBrandId: pending.brandId,
        vendorId,
        pending: { requisition: pending.requisition, unitCostByLine: pending.unitCostByLine },
      },
      {
        onSuccess: (purchaseOrder) => {
          onDone(pendingKey(pending))
          toast.success(t('shortages.ordered', { orderNumber: purchaseOrder.order_number }))
          void navigate(`/purchase-orders/${purchaseOrder.id}`)
        },
        onError: (error) => {
          toast.error(getErrorMessage(error, t('shortages.orderFailed')))
          // Already linked to an order, or no longer open: it can never be ordered. A 404 may only be the vendor, so it stays.
          if (error instanceof RequisitionOrderError && error.status !== null && TERMINAL_STATUSES.has(error.status)) {
            onDone(pendingKey(pending))
          }
        },
      },
    )

  return (
    <Card data-testid="pending-requisition">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{pending.make}</CardTitle>
        <p className="text-sm text-warning">{t('shortages.pendingNotice')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul>
          {pending.requisition.lines.map((line) => (
            <li key={line.id} className="flex flex-wrap justify-between gap-2 border-t py-2 first:border-t-0">
              <span className="min-w-0 break-words">
                {line.itemNo} {line.description} · {line.workshopOrderNumber}
              </span>
              <span className="tabular-nums">{formatQuantity(Number(line.quantity))}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <VendorPicker
            vendors={brandVendors}
            loaded={vendorsLoaded}
            value={vendorId}
            onChange={setVendorId}
            id={`pending-${pendingKey(pending)}`}
          />
          <SubmitButtonPending
            pending={order.isPending}
            label={t('shortages.order')}
            onClick={retry}
            disabled={!vendorId}
            className="max-sm:min-h-11 max-sm:w-full"
          />
        </div>
      </CardContent>
    </Card>
  )
}
