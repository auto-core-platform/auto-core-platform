import { useTranslation } from 'react-i18next'
import { findForeignReceiptLines } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'

/** AUT-4592: names the lines that no longer fit the company of the bill (e.g. after a change of the company). */
export function PurchaseBillForeignLines({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  // While a new draft is created, its receipts are billed and no longer offered: that says nothing about the company.
  const canTell = form.isUnbilledLoaded && !form.isCreating
  const foreign = canTell ? findForeignReceiptLines(form.lines, form.unbilledItems) : []
  if (foreign.length === 0) return null
  const names = foreign
    .map((line) => (line.receiptNumber ? `${line.description} (${line.receiptNumber})` : line.description))
    .join(', ')
  return (
    <p role="status" className="text-sm text-destructive break-words">
      {t('purchaseBills.form.otherCompanyLines', { lines: names })}
    </p>
  )
}
