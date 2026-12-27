import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { isUnitCostRequired, isUnreadableUnitCost, unitCostInputValue, unitCostUpdates } from '../bill-utils'
import { hasTooManyPriceDecimals } from '@/lib/unit-price'
import { hasMinusSign } from '../bill-line-signs'
import type { BillLine } from '../types'
import { PurchaseBillAmountError } from './PurchaseBillAmountError'
import { PurchaseBillPriceDeviation } from './PurchaseBillPriceDeviation'
import { returnToSearchOnEnter, unitCostInputId } from '../hooks/useBillKeyboardFlow'

/** Unit cost of a bill line, typed like on the paper bill ("2.500" is 2500). */
export function PurchaseBillUnitCostInput({
  line,
  onChange,
}: {
  line: BillLine
  onChange: (updates: Partial<BillLine>) => void
}) {
  const { t } = useTranslation('finance')
  const unreadable = isUnreadableUnitCost(line.unitCostText)
  const required = isUnitCostRequired(line)
  const errorId = `unit-cost-error-${line.tempId}`

  return (
    <>
      <Input
        id={unitCostInputId(line.tempId)}
        onKeyDown={returnToSearchOnEnter}
        type="text"
        inputMode="decimal"
        value={unitCostInputValue(line)}
        required={required}
        aria-invalid={unreadable || (required && !(line.unitCost > 0))}
        aria-describedby={unreadable ? errorId : undefined}
        aria-label={t('columns.unitCost')}
        className="@max-3xl:min-h-11 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
        onChange={(event) => onChange(unitCostUpdates(event.target.value))}
      />
      {unreadable ? <PurchaseBillAmountError id={errorId} minus={hasMinusSign(line.unitCostText)} tooPrecise={hasTooManyPriceDecimals(line.unitCostText ?? '')} /> : <PurchaseBillPriceDeviation line={line} />}
    </>
  )
}
