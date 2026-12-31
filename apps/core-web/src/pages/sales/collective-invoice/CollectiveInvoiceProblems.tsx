import { useTranslation } from 'react-i18next'
import { translateApiError } from '@/api/api-error'
import type { CollectiveInvoiceProblem, CollectivePreviewPart } from '@/api/collective-invoice'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { formatTaxRatePercent } from '@/lib/format/display'
import { deliveryPartText } from '@/pages/sales-orders/use-delivery-quantity'
import { missingFieldNames } from './collective-problem-fields'

type Deliveries = CollectivePreviewPart['deliveries']

/** The server counts the lines over the whole invoice; the page shows no numbers, so name delivery note and part. */
function lineName(deliveries: Deliveries, lineNumber: string): string | undefined {
  return deliveries.flatMap(({ delivery_number: number, lines }) => lines.map((line) => `${number} · ${deliveryPartText(line)}`))[Number(lineNumber) - 1]
}

/** What exactly is missing: the names of the fields, the line and its VAT rate. */
function useProblemDetail(deliveries: Deliveries) {
  const { t, i18n } = useTranslation(['sales', 'customers', 'settings', 'common'])
  return ({ missing_fields: missing, line_number: line, tax_rate: rate }: CollectiveInvoiceProblem): string => {
    const fields = missingFieldNames(missing, (key) => t(key))
    return [
      fields ? t('invoices.collective.problem.missing', { fields }) : null,
      line ? lineName(deliveries, line) : null,
      rate ? t('invoices.collective.problem.rate', { rate: formatTaxRatePercent(rate, i18n.language) }) : null,
    ].filter(Boolean).join(' · ')
  }
}

function Problem({ problem, deliveries }: { problem: CollectiveInvoiceProblem; deliveries: Deliveries }) {
  const detail = useProblemDetail(deliveries)(problem)
  return (
    <li>
      <p className="text-destructive">{translateApiError({ response: { status: 422, data: { code: problem.code } } })}</p>
      {detail ? <p>{detail}</p> : null}
    </li>
  )
}

type Props = { part: Pick<CollectivePreviewPart, 'problems' | 'blocked_customers'> & Partial<Pick<CollectivePreviewPart, 'deliveries'>> }

/**
 * Everything that stops this part, and the customers whose block has to be overridden. A row of the overview has no
 * deliveries: a problem of a line then stands without the line.
 */
export function CollectiveInvoiceProblems({ part: { problems, deliveries = [], blocked_customers: blockedCustomers } }: Props) {
  const { t } = useTranslation('sales')
  if (problems.length === 0 && blockedCustomers.length === 0) return null
  return (
    <ul aria-label={t('invoices.collective.problem.list')} className="space-y-2 break-words rounded-md border border-destructive/30 p-3 text-sm">
      {problems.map((problem, index) => (
        <Problem key={`${problem.code}-${index}`} problem={problem} deliveries={deliveries} />
      ))}
      {blockedCustomers.map((customer) => (
        <li key={customer.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{customer.name}</span>
          <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
        </li>
      ))}
    </ul>
  )
}
