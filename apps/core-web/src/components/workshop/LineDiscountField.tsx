import { useState, type FocusEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { formatCurrency } from '@/lib/format'
import { discountPatch, isDiscountAllowed, parseDiscount, type DiscountMode, type LineDiscountPatch } from './line-discount'
import { formatLineNumberText } from './line-number-input'

export function DiscountModeSelect({ mode, label, onChange }: { mode: DiscountMode; label: string; onChange: (mode: DiscountMode) => void }) {
  return (
    <select
      aria-label={label}
      className="h-11 rounded-md border border-input bg-background px-2 text-base sm:h-8 md:text-sm"
      value={mode}
      onChange={(event) => onChange(event.target.value as DiscountMode)}
    >
      <option value="PERCENTAGE">%</option>
      <option value="FLAT_AMOUNT">€</option>
    </select>
  )
}

/** The kind the field shows: the one picked in the select, until the stored discount changes. */
function useDiscountMode(stored: DiscountMode, saved: string) {
  const [chosen, setChosen] = useState<DiscountMode | null>(null)
  const [seen, setSeen] = useState(saved)
  if (seen !== saved) {
    setSeen(saved)
    setChosen(null)
  }
  return [chosen ?? stored, setChosen] as const
}

/**
 * The editable discount of a line, in percent or net EUR (AUT-4354, AUT-3889). Saves on blur or Enter; an
 * unreadable entry goes back, one above 100 % or above the line is refused with the limit.
 */
export function LineDiscountField({
  percent,
  amount,
  lineAmount,
  lineName,
  onCommit,
}: {
  percent: number
  amount: number
  /** Quantity times unit price: the most a EUR discount may be. */
  lineAmount: number
  lineName: string
  onCommit: (patch: LineDiscountPatch) => void
}) {
  const { t } = useTranslation('workshop')
  const stored: DiscountMode = amount > 0 ? 'FLAT_AMOUNT' : 'PERCENTAGE'
  const [mode, chooseMode] = useDiscountMode(stored, `${percent}/${amount}`)
  const [draft, setDraft] = useState<string | null>(null)
  /** The kind whose limit a typed value broke. */
  const [refused, setRefused] = useState<DiscountMode | null>(null)
  const storedValue = mode === 'PERCENTAGE' ? percent : amount
  const commit = () => {
    const value = draft === null ? null : parseDiscount(draft)
    setDraft(null)
    if (value === null) return
    const allowed = isDiscountAllowed(mode, value, lineAmount)
    setRefused(allowed ? null : mode)
    if (!allowed) return
    chooseMode(null)
    // 0 removes whichever kind is stored.
    const unchanged = value === 0 ? !percent && !amount : mode === stored && value === storedValue
    if (!unchanged) onCommit(discountPatch(mode, value))
  }
  // Leaving the row without a new value goes back to the kind that counts.
  const leaveRow = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) chooseMode(null)
  }
  return (
    <div className="space-y-1" onBlur={leaveRow}>
      <div className="flex min-h-11 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{t('taskLineEditor.discount')}</span>
        <Input
          inputMode="decimal"
          className="h-11 w-20 sm:h-8"
          aria-label={t(mode === 'PERCENTAGE' ? 'taskLineEditor.discountAria' : 'taskLineEditor.discountAmountAria', { name: lineName })}
          aria-invalid={refused !== null || undefined}
          value={draft ?? (storedValue ? formatLineNumberText(storedValue) : '')}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <DiscountModeSelect
          mode={mode}
          label={t('taskLineEditor.discountModeAria', { name: lineName })}
          onChange={(next) => {
            chooseMode(next)
            setDraft(null)
            setRefused(null)
          }}
        />
      </div>
      {refused && (
        <p role="alert" className="text-xs text-destructive">
          {t('taskLineEditor.discountMax', { max: refused === 'PERCENTAGE' ? '100 %' : formatCurrency(lineAmount) })}
        </p>
      )}
    </div>
  )
}
