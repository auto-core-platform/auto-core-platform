import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useWorkshopOrder } from '@/api/workshop'
import type { Invoice } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Whether the invoice is a workshop draft that can only be issued from its order. */
export function isWorkshopDraft(invoice: Invoice): boolean {
  return invoice.status === 'DRAFT' && Boolean(invoice.workshop_order_id)
}

/** Shows the source order of a workshop draft and the next step: issue it in the order. */
export function InvoiceWorkshopOrderCard({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const orderId = invoice.workshop_order_id ?? ''
  const { data: order } = useWorkshopOrder(orderId)
  const orderPath = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
  const orderNumber = order?.order_number ?? t('invoices.detail.workshopOrderFallback')

  return (
    <Card data-testid="invoice-workshop-order-card">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 max-sm:flex-col max-sm:items-stretch">
        <div className="text-sm">
          <div className="text-muted-foreground">{t('invoices.detail.workshopOrder')}</div>
          <Link to={orderPath} className="font-medium underline-offset-4 hover:underline">
            {orderNumber}
          </Link>
        </div>
        <Button asChild className="max-sm:min-h-11">
          <Link to={orderPath}>
            {t('invoices.detail.issueInOrder')}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}
