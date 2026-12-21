import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrder } from '@/api/workshop'
import { useInvoiceSite } from './use-invoice-site'
import type { Invoice } from '@/api/types'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { invoiceOpenWorkshopOrderAction } from '@/features/actions/invoice-actions'

/** Shows the source order of a workshop draft and the next step: issue it in the order. */
export function InvoiceWorkshopOrderCard({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  const { isOtherSite } = useInvoiceSite(invoice)
  const { data: order } = useWorkshopOrder(isOtherSite ? '' : (invoice.workshop_order_id ?? ''))
  const orderNumber = order?.order_number ?? invoice.workshop_order?.order_number

  return (
    <Card data-testid="invoice-workshop-order-card">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 max-sm:flex-col max-sm:items-stretch">
        <div className="text-sm">
          <div className="text-muted-foreground">{t('invoices.detail.workshopOrder')}</div>
          {orderNumber ? <div className="font-medium">{orderNumber}</div> : null}
        </div>
        <RegistryActionButton
          action={invoiceOpenWorkshopOrderAction(t)}
          record={invoice}
          runContext={{ navigate }}
          access={access}
          variant="default"
          className="max-sm:min-h-11"
        />
      </CardContent>
    </Card>
  )
}
