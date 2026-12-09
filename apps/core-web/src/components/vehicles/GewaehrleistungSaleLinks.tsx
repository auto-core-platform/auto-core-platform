import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { VehicleSale } from '@/api/vehicle-stock'

const LINK_CLASS = 'inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline'

/** Links from the vehicle's warranty section to the sale and its invoice. */
export function GewaehrleistungSaleLinks({ sale }: { sale: Pick<VehicleSale, 'id' | 'sale_number' | 'invoice'> }) {
  const { t } = useTranslation('vehicles')
  const { invoice } = sale
  return (
    <p className="flex flex-wrap gap-x-4 text-sm">
      <Link className={LINK_CLASS} to={`/vehicle-stock/sales/${sale.id}`}>
        {t('gewaehrleistungSection.saleLink', { number: sale.sale_number })}
      </Link>
      {invoice ? (
        <Link className={LINK_CLASS} to={`/sales/invoices/${invoice.id}`}>
          {invoice.invoice_number
            ? t('gewaehrleistungSection.invoiceLinkNumber', { number: invoice.invoice_number })
            : t('gewaehrleistungSection.invoiceLink')}
        </Link>
      ) : null}
    </p>
  )
}
