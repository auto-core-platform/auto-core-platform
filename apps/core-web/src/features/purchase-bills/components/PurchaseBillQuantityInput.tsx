import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { lineQuantityIssue, quantityInputValue, quantityUpdates } from '../bill-line-signs'
import type { BillLine } from '../types'

/** Quantity of a bill line, a text field so that "-1" and "2,5" stay as typed (AUT-3263). */
export function PurchaseBillQuantityInput({
  line,
  overDelivered,
  onChange,
}: {
  line: BillLine
  overDelivered: boolean
  onChange: (updates: Partial<BillLine>) => void
}) {
  const { t } = useTranslation('finance')
  const issue = lineQuantityIssue(line)
  const errorId = `quantity-error-${line.tempId}`

  return (
    <>
      <Input
        type="text"
        inputMode="decimal"
        aria-label={t('columns.qty')}
        aria-required
        value={quantityInputValue(line)}
        aria-invalid={overDelivered || issue !== null}
        aria-describedby={issue ? errorId : undefined}
        className="@max-3xl:min-h-11 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
        onChange={(event) => onChange(quantityUpdates(event.target.value))}
      />
      {issue && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {t(`purchaseBills.form.quantityIssue.${issue}`)}
        </p>
      )}
    </>
  )
}
