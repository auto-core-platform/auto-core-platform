import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CollectiveInvoiceOverviewRow as Row } from '@/api/collective-invoice'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/utils'
import { isTickable } from './collective-invoice-reason'
import { PartAmounts } from './CollectiveInvoicePart'
import { CollectiveInvoiceProblems } from './CollectiveInvoiceProblems'

type Props = { row: Row; month: string; companyId: string; ticked: boolean; disabled: boolean; onTick: (ticked: boolean) => void }

/** Site, place among the invoices of the month, and what is in the invoice. */
function RowFacts({ row, place }: { row: Row; place: string | null }) {
  const { t } = useTranslation('sales')
  const hasReturns = Number(row.returned_net) !== 0
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {[row.site.name, place, t('invoices.list.delivered.deliveries', { count: row.delivery_count })].filter(Boolean).join(' · ')}
      </p>
      {hasReturns ? <p className="text-sm">{t('invoices.collective.overview.returned', { amount: formatCurrency(row.returned_net) })}</p> : null}
    </>
  )
}

/** One invoice of the month. A row that cannot be issued here has no tick and says why. */
export function CollectiveOverviewRow({ row, month, companyId, ticked, disabled, onTick }: Props) {
  const { t } = useTranslation('sales')
  const { recipient, site } = row
  const place = row.part_count > 1 ? t('invoices.collective.part', { index: row.part_number, count: row.part_count }) : null
  const params = new URLSearchParams({ customer: recipient.id, site: site.id, month, company: companyId })
  return (
    <li className="flex items-start gap-2 rounded-lg border bg-card p-3" data-testid="collective-overview-row">
      <span className="inline-flex size-11 shrink-0 items-center justify-center">
        <Checkbox
          checked={ticked}
          disabled={disabled || !isTickable(row)}
          aria-label={t('invoices.collective.overview.selectRow', { customer: recipient.name, site: [site.name, place].filter(Boolean).join(', ') })}
          onCheckedChange={(value) => onTick(value === true)}
        />
      </span>
      <div className="min-w-0 flex-1 space-y-2 break-words">
        <div>
          <div className="flex flex-wrap items-center gap-x-2">
            <Link
              to={`${APP_ROUTE_PATHS.salesInvoiceCollective}?${params}`}
              className="inline-flex min-h-11 min-w-11 items-center font-medium underline underline-offset-2"
            >
              {recipient.name}
            </Link>
            {row.month_finished ? null : <Badge variant="outline">{t('invoices.collective.monthRunning')}</Badge>}
          </div>
          <RowFacts row={row} place={place} />
        </div>
        <CollectiveInvoiceProblems part={row} />
        {row.missing_order_number ? <p className="text-sm text-destructive">{t('invoices.collective.overview.orderNumberMissing')}</p> : null}
        <div className="max-w-md">
          <PartAmounts part={row} />
        </div>
      </div>
    </li>
  )
}
