import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WarrantyClaim } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** AUT-4228: the invoices whose lines carry the claim. */
export function ClaimInvoices({ invoices = [] }: { invoices: WarrantyClaim['invoices'] }) {
  const { t } = useTranslation('workshop')
  const mayOpen = can(useAccess(), 'invoice.read')
  if (invoices.length === 0) return null

  return (
    <section aria-labelledby="warranty-claim-invoices" className="space-y-1">
      <h3 id="warranty-claim-invoices" className="text-sm font-medium">
        {t('warranty.editor.invoices')}
      </h3>
      <ul>
        {invoices.map((invoice) => (
          <li key={invoice.id} className="flex items-center gap-2 text-sm">
            {mayOpen ? (
              <Link
                to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', invoice.id)}
                className="inline-flex min-h-11 items-center font-medium text-primary hover:underline md:min-h-0"
              >
                {invoice.number}
              </Link>
            ) : (
              <span className="font-medium">{invoice.number}</span>
            )}
            <StatusBadge status={invoice.status} />
          </li>
        ))}
      </ul>
    </section>
  )
}
