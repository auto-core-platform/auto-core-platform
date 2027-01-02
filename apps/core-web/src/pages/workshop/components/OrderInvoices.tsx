import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { WorkshopInvoiceSummary, WorkshopOrder } from '@/api/types'
import { SideCardContent, SideCardHeader } from '@/components/document/SideCardHeader'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { formatInvoiceNumber } from '@/lib/format'
import { billingNoticeInvoices } from './billing-notice-invoices'

/** Number, status and link per invoice. */
export function InvoiceLinks({ invoices, showBearer }: { invoices: WorkshopInvoiceSummary[]; showBearer: boolean }) {
  const { t } = useTranslation(['workshop', 'enums'])
  return (
    <ul className="space-y-1">
      {invoices.map((invoice) => (
        <li key={invoice.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button asChild variant="link" size="sm" className="min-h-11 px-0 sm:pointer-fine:min-h-8">
            <Link to={`/sales/invoices/${invoice.id}`} data-testid={`order-invoice-${invoice.id}`}>
              {showBearer ? formatInvoiceNumber(invoice) : t('workshop:costBearers.invoice', { number: formatInvoiceNumber(invoice) })}
            </Link>
          </Button>
          {showBearer && (
            <span className="text-sm text-muted-foreground">{t(`enums:costBearer.${invoice.cost_bearer ?? 'CUSTOMER'}`)}</span>
          )}
          {invoice.status && <StatusBadge status={invoice.status} />}
        </li>
      ))}
    </ul>
  )
}

/** AUT-4047: every draft and invoice of the order, also once the order is invoiced. */
export function OrderInvoices({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  // AUT-4049: what the billing notice lists is not repeated here.
  const noticed = new Set(billingNoticeInvoices(order).map((invoice) => invoice.id))
  const invoices = (order.invoices ?? []).filter((invoice) => !noticed.has(invoice.id))
  if (invoices.length === 0 || !canOpenBackOfficeDetail(access)) return null
  return (
    <section aria-label={t('costBearers.invoicesTitle')} className="rounded-xl border bg-card" data-testid="order-invoices">
      <SideCardHeader title={t(noticed.size > 0 ? 'costBearers.moreInvoicesTitle' : 'costBearers.invoicesTitle')} compact />
      <SideCardContent compact empty={false}>
        <InvoiceLinks invoices={invoices} showBearer />
      </SideCardContent>
    </section>
  )
}
