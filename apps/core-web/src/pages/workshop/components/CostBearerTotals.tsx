import { useTranslation } from 'react-i18next'
import type { OrderCostBearerGroup, WorkshopInvoiceSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/utils'
import type { CostBearerView } from './cost-bearer-view'
import { InvoiceLinks } from './OrderInvoices'

function GroupRow({
  group,
  amount,
  invoices,
}: {
  group: OrderCostBearerGroup
  amount: number
  invoices: WorkshopInvoiceSummary[]
}) {
  const { t } = useTranslation(['workshop', 'enums'])
  const isCustomer = group.cost_bearer === 'CUSTOMER'
  return (
    <li className="space-y-1 py-2" data-testid={`cost-bearer-${group.cost_bearer}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 ${isCustomer ? 'text-xl font-bold' : 'text-sm font-semibold'}`}>
        <span>{isCustomer ? t('workshop:costBearers.customerPays') : t(`enums:costBearer.${group.cost_bearer}`)}</span>
        <span>{formatCurrency(amount)}</span>
      </div>
      {invoices.length > 0 ? (
        <InvoiceLinks invoices={invoices} showBearer={false} />
      ) : (
        <p className="text-xs text-muted-foreground">{t('workshop:costBearers.noDraft')}</p>
      )}
      {group.payer_missing && <p className="text-xs text-destructive">{t('workshop:costBearers.payerMissing')}</p>}
    </li>
  )
}

/** AUT-4047: who pays what, with the gross amount and the invoice of every cost bearer. */
export function CostBearerTotals({ view, invoices }: { view: CostBearerView; invoices: WorkshopInvoiceSummary[] }) {
  const { t } = useTranslation(['workshop', 'enums'])
  if (view.status === 'loading') {
    return <p role="status" className="text-sm text-muted-foreground">{t('workshop:costBearers.loading')}</p>
  }
  if (view.status === 'error') {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        <span>{t('workshop:costBearers.loadFailed')}</span>
        <Button type="button" variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={view.retry}>
          {t('workshop:costBearers.retry')}
        </Button>
      </div>
    )
  }
  const { summary, customer } = view
  return (
    <ul className="w-full max-w-md divide-y rounded-xl border bg-muted/20 px-4 py-2" data-testid="cost-bearer-totals">
      {summary.groups.map((group) => (
        <GroupRow
          key={group.cost_bearer}
          group={group}
          amount={group.cost_bearer === 'CUSTOMER' ? customer.gross : Number(group.total_gross)}
          invoices={invoices.filter(
            (invoice) => !invoice.fully_credited_at && (invoice.cost_bearer ?? 'CUSTOMER') === group.cost_bearer,
          )}
        />
      ))}
      {summary.internal_net !== null && (
        <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="cost-bearer-INTERNAL">
          <span className="text-muted-foreground">{t('workshop:costBearers.internal')}</span>
          <span className="text-muted-foreground">{t('workshop:costBearers.net', { amount: formatCurrency(Number(summary.internal_net)) })}</span>
        </li>
      )}
    </ul>
  )
}
