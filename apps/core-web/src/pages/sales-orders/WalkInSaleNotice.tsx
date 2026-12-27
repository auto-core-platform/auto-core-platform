import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency } from '@/lib/utils'
import type { WalkInSale } from '@/api/sales-orders'

/** What a sale without customer data allows, and the way out for a business that deducts input VAT. */
export function WalkInSaleNotice({ sale, onCompanyInvoice }: { sale: WalkInSale; onCompanyInvoice: () => void }) {
  const { t } = useTranslation('sales')
  return (
    <div className="col-span-full space-y-2 rounded-md border bg-muted/50 p-3 text-sm" data-testid="walk-in-notice">
      <p>{t('orders.walkIn.limit', { limit: formatCurrency(Number(sale.limitGross)) })}</p>
      {sale.countryIso === 'AT' && (
        <div className="flex items-center gap-1.5">
          <p>{t('orders.walkIn.cashReceipt')}</p>
          <InfoHint label={t('orders.walkIn.cashReceiptInfoAria')}>{t('orders.walkIn.cashReceiptInfo')}</InfoHint>
        </div>
      )}
      <Button type="button" variant="outline" className="min-h-11" onClick={onCompanyInvoice} data-action-exempt="ui-state">
        {t('orders.walkIn.companyInvoice')}
      </Button>
    </div>
  )
}
