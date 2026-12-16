import { useTranslation } from 'react-i18next'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

/** Units counted in whole pieces; mirrors `isWholeNumberUnit` of the API. */
const WHOLE_NUMBER_UNITS: ReadonlySet<string> = new Set([
  'pcs', 'pc', 'piece', 'pieces', 'stk', 'stk.', 'st', 'st.', 'stck', 'ea', 'stück', 'stueck', 'set',
])

/** Unknown unit (not loaded yet) is not blocked here; the API still checks it. */
function isWholeNumberUnit(unit: string | null | undefined): boolean {
  return unit != null && WHOLE_NUMBER_UNITS.has(unit.trim().toLowerCase())
}

/** `positive`: above 0. `nonNegative`: 0 or more. `nonZero`: signed, but not 0. */
type QuantityRule = 'positive' | 'nonNegative' | 'nonZero'

type QuantityIssue = 'required' | 'unreadable' | 'minOne' | 'notPositive' | 'negative' | 'zero' | 'notWhole' | 'tooManyDecimals'

const QUANTITY_PATTERN = /^-?\d+(?:[.,]\d+)?$/

/** Reads "1,5" and "1.5" alike; null when the text is not one plain number. */
export function parseQuantityText(text: string): number | null {
  const trimmed = text.trim()
  return QUANTITY_PATTERN.test(trimmed) ? Number(trimmed.replace(',', '.')) : null
}

function decimalsOf(text: string): number {
  return text.trim().split(/[.,]/)[1]?.length ?? 0
}

function signIssue(value: number, rule: QuantityRule, whole: boolean): QuantityIssue | null {
  if (rule === 'positive' && value <= 0) return whole ? 'minOne' : 'notPositive'
  if (rule === 'nonNegative' && value < 0) return 'negative'
  if (rule === 'nonZero' && value === 0) return 'zero'
  return null
}

/** First reason a typed quantity cannot be booked; null when it can. */
export function quantityIssue(text: string, options: { unit?: string | null; rule: QuantityRule }): QuantityIssue | null {
  if (text.trim() === '') return 'required'
  const value = parseQuantityText(text)
  if (value === null) return 'unreadable'
  const whole = isWholeNumberUnit(options.unit)
  const sign = signIssue(value, options.rule, whole)
  if (sign) return sign
  if (whole && !Number.isInteger(value)) return 'notWhole'
  return decimalsOf(text) > 3 ? 'tooManyDecimals' : null
}

/** Translated one-line reason (see `quantityField.*`); null when valid. */
export function useQuantityReason() {
  const { t } = useTranslation('inventory')
  return (text: string, options: { unit?: string | null; rule: QuantityRule }): string | null => {
    const issue = quantityIssue(text, options)
    return issue ? t(`quantityField.${issue}`) : null
  }
}

/** Attributes of the quantity input: no native bubble, required, invalid and linked to the reason line once typed. */
export function quantityInputProps(options: { text: string; reason: string | null; reasonId: string }) {
  const invalid = Boolean(options.reason) && options.text.trim() !== ''
  return {
    inputMode: 'decimal' as const,
    'aria-required': true as const,
    ...(invalid ? { 'aria-invalid': true as const, 'aria-describedby': options.reasonId } : {}),
  }
}

/** Submit button with its visible reason line directly underneath (AUT-2480). */
export function QuantitySubmit({
  id,
  label,
  reason,
  pending,
  className,
}: {
  id: string
  label: string
  reason: string | null
  pending: boolean
  className?: string
}) {
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <SubmitButtonPending
        type="submit"
        pending={pending}
        disabled={Boolean(reason)}
        describedBy={disabledReasonDescribedBy(id, reason)}
        label={label}
        className={className}
      />
      <DisabledReason id={id} reason={reason} />
    </div>
  )
}
