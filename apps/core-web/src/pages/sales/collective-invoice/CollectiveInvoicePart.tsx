import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectivePreviewPart as Part } from '@/api/collective-invoice'
import { FactList } from '@/components/page/FactList'
import { PageCard } from '@/components/page/PageCard'
import { Button } from '@/components/ui/button'
import { formatTaxRatePercent } from '@/lib/format/display'
import { formatCurrency } from '@/lib/utils'
import { CollectiveInvoiceDelivery } from './CollectiveInvoiceDelivery'
import { CollectiveInvoiceProblems } from './CollectiveInvoiceProblems'

const DELIVERIES_AT_ONCE = 50

/** Net, VAT per rate and gross as the server worked them out. */
export function usePartAmounts() {
  const { t, i18n } = useTranslation('sales')
  return (part: Pick<Part, 'total_net' | 'vat' | 'total_gross'>) => ({
    net: { id: 'net', label: t('invoices.detail.totals.net'), text: formatCurrency(part.total_net) },
    vat: part.vat.map(({ rate, tax }) => ({
      id: rate,
      label: t('invoices.detail.totals.taxRate', { rate: formatTaxRatePercent(rate, i18n.language) }),
      text: formatCurrency(tax),
    })),
    gross: { id: 'gross', label: t('invoices.detail.totals.total'), text: formatCurrency(part.total_gross) },
  })
}

export function PartAmounts({ part }: { part: Pick<Part, 'total_net' | 'vat' | 'total_gross'> }) {
  const { net, vat, gross } = usePartAmounts()(part)
  return <FactList items={[net, ...vat, gross].map(({ id, label, text }) => ({ id, label, value: text }))} />
}

function Deliveries({ part }: { part: Part }) {
  const { t } = useTranslation('sales')
  const [shown, setShown] = useState(DELIVERIES_AT_ONCE)
  const hidden = part.deliveries.length - shown
  return (
    <>
      <ul aria-label={t('invoices.collective.deliveries')} className="divide-y">
        {part.deliveries.slice(0, shown).map((delivery) => (
          <CollectiveInvoiceDelivery key={delivery.id} delivery={delivery} />
        ))}
      </ul>
      {hidden > 0 ? (
        <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={() => setShown(shown + DELIVERIES_AT_ONCE)}>
          {t('invoices.collective.showMore', { count: hidden })}
        </Button>
      ) : null}
    </>
  )
}

type Props = {
  part: Part
  /** Place among the invoices of the month; left out for a single one. */
  place?: { index: number; count: number }
  /** Own button of this part. Without it the bar of the page shows amounts and button, on a phone only the gross amount. */
  action?: ReactNode
}

/** One invoice of the month: what stops it, its deliveries and its amounts. */
export function CollectiveInvoicePart({ part, place, action }: Props) {
  const { t } = useTranslation('sales')
  const deliveries = t('invoices.list.delivered.deliveries', { count: part.delivery_count })
  const title = place ? `${t('invoices.collective.part', place)} · ${deliveries}` : deliveries
  return (
    <PageCard title={title} testId="collective-invoice-part">
      <CollectiveInvoiceProblems part={part} />
      <Deliveries part={part} />
      <div className={action ? 'max-w-md' : 'max-w-md md:hidden'}>
        <PartAmounts part={part} />
      </div>
      {action}
    </PageCard>
  )
}
