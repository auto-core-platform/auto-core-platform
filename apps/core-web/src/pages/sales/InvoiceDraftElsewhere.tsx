import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Invoice } from '@/api/types'
import { PageCard } from '@/components/page/PageCard'
import { RecordPage } from '@/components/page/RecordPage'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatInvoiceNumber } from '@/lib/format/display'

/** The document a draft belongs to that this editor does not support (work order or vehicle sale). */
function draftSource(invoice: Invoice) {
  if (invoice.status !== 'DRAFT' || invoice.sales_order_id) return null
  if (invoice.workshop_order_id) {
    return {
      path: APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', invoice.workshop_order_id),
      titleKey: 'invoices.draft.unsupportedWorkshopTitle',
      descriptionKey: 'invoices.draft.unsupportedWorkshopDescription',
      labelKey: 'invoices.draft.openWorkshopOrder',
    } as const
  }
  if (invoice.vehicle_sale_id) {
    return {
      path: APP_ROUTE_PATHS.vehicleStockSaleDetail.replace(':id', invoice.vehicle_sale_id),
      titleKey: 'invoices.draft.unsupportedVehicleSaleTitle',
      descriptionKey: 'invoices.draft.unsupportedVehicleSaleDescription',
      labelKey: 'invoices.draft.openVehicleSale',
    } as const
  }
  return null
}

const NOT_SUPPORTED = { titleKey: 'invoices.draft.unsupportedTitle', descriptionKey: 'invoices.draft.unsupportedDescription' } as const
const NOT_EDITABLE = { titleKey: 'invoices.draft.notEditableTitle', descriptionKey: 'invoices.draft.notEditableDescription' } as const

/** Instead of the editor: why this invoice is not edited here, and the way to where it is. */
export function InvoiceDraftElsewhere({ invoice, back }: { invoice: Invoice; back: { to: string; label: string } }) {
  const { t } = useTranslation('sales')
  const source = draftSource(invoice)
  const { titleKey, descriptionKey } = source ?? (invoice.sales_order_id ? NOT_EDITABLE : NOT_SUPPORTED)
  return (
    <RecordPage back={back} title={formatInvoiceNumber(invoice)} status={<StatusBadge status={invoice.status} />}>
      <PageCard title={t(titleKey)}>
        <p className="text-sm text-muted-foreground">{t(descriptionKey)}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          {source ? <Button asChild><Link to={source.path}>{t(source.labelKey)}</Link></Button> : null}
          <Button asChild variant="outline">
            <Link to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.id)}>{t('invoices.draft.viewInvoice')}</Link>
          </Button>
        </div>
      </PageCard>
    </RecordPage>
  )
}
