import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { PurchaseOrder } from '@/api/types'
import type { PageFact } from '@/components/page/RecordPage'
import { formatDate } from '@/lib/format'
import { deliveryDayOf } from './purchase-order-delivery'
import { canEditDeliveryDate, PurchaseOrderDeliveryDateField } from './PurchaseOrderDeliveryDateField'

/** Vendor, created, sent and delivery date in one line; the delivery date is edited in place. A date that is missing and cannot be entered is left out. */
export function usePurchaseOrderFacts(po: PurchaseOrder): (PageFact | null)[] {
  const { t } = useTranslation('finance')
  const access = useAccess()
  return [
    {
      id: 'vendor',
      label: t('purchaseOrders.detail.vendorCard'),
      value: po.vendor?.name ?? '–',
      to: `/vendors/${po.vendor_id}`,
      testId: 'po-vendor-link',
      important: true,
    },
    { id: 'created', label: t('purchaseOrders.detail.created'), value: formatDate(po.createdAt) },
    po.sent_at
      ? { id: 'sent', label: t('purchaseOrders.delivery.sentAt'), value: formatDate(po.sent_at), testId: 'purchase-order-sent-at' }
      : null,
    deliveryDayOf(po) || canEditDeliveryDate(access, po)
      ? { id: 'delivery', label: t('purchaseOrders.delivery.date'), value: <PurchaseOrderDeliveryDateField po={po} />, important: true }
      : null,
  ]
}
