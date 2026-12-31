import { useTranslation } from 'react-i18next'
import { translateApiError } from '@/api/api-error'
import type { CollectiveInvoiceBlockedCustomer, CollectiveInvoiceProblem } from '@/api/collective-invoice'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { formatTaxRatePercent } from '@/lib/format/display'
import { missingFieldNames } from './collective-problem-fields'

/** What exactly is missing: the names of the fields, the line and its VAT rate. */
function useProblemDetail() {
  const { t, i18n } = useTranslation(['sales', 'customers', 'settings'])
  return ({ missing_fields: missing, line_number: line, tax_rate: rate }: CollectiveInvoiceProblem): string => {
    const fields = missingFieldNames(missing, (key) => t(key))
    return [
      fields ? t('invoices.collective.problem.missing', { fields }) : null,
      line ? t('invoices.collective.problem.line', { line }) : null,
      rate ? t('invoices.collective.problem.rate', { rate: formatTaxRatePercent(rate, i18n.language) }) : null,
    ].filter(Boolean).join(' · ')
  }
}

function Problem({ problem }: { problem: CollectiveInvoiceProblem }) {
  const detail = useProblemDetail()(problem)
  return (
    <li>
      <p className="text-destructive">{translateApiError({ response: { status: 422, data: { code: problem.code } } })}</p>
      {detail ? <p>{detail}</p> : null}
    </li>
  )
}

/** Everything that stops this part, and the customers whose block has to be overridden. */
export function CollectiveInvoiceProblems({ problems, blockedCustomers }: { problems: readonly CollectiveInvoiceProblem[]; blockedCustomers: readonly CollectiveInvoiceBlockedCustomer[] }) {
  const { t } = useTranslation('sales')
  if (problems.length === 0 && blockedCustomers.length === 0) return null
  return (
    <ul aria-label={t('invoices.collective.problem.list')} className="space-y-2 break-words rounded-md border border-destructive/30 p-3 text-sm">
      {problems.map((problem, index) => (
        <Problem key={`${problem.code}-${index}`} problem={problem} />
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
