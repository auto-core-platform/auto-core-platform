import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { parseDecimalInput } from '@/lib/decimal-input'
import { formatLineNumberText } from './line-number-input'

/** A valid percent from 0 to 100; empty means no discount; anything else is refused. */
export function parseDiscountPercent(text: string): number | null {
  if (!text.trim()) return 0
  const value = parseDecimalInput(text)
  return value !== null && value >= 0 && value <= 100 ? value : null
}

/** The editable line discount of a part line (AUT-4354). Saves on blur or Enter; an invalid entry goes back. */
export function LineDiscountField({
  value,
  lineName,
  onCommit,
}: {
  value: number
  lineName: string
  onCommit: (percent: number) => void
}) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const percent = draft === null ? null : parseDiscountPercent(draft)
    setDraft(null)
    if (percent !== null && percent !== value) onCommit(percent)
  }
  return (
    <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground">
      {t('taskLineEditor.discount')}
      <Input
        inputMode="decimal"
        className="h-11 w-20 sm:h-8"
        aria-label={t('taskLineEditor.discountAria', { name: lineName })}
        value={draft ?? (value ? formatLineNumberText(value) : '')}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </label>
  )
}
