import { useTranslation } from 'react-i18next'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { PartBlockerLine } from '../part-blockers'

/** Line quantity after a "not needed" return: what was already issued stays on the line (server rule). */
function quantityAfterReturn(line: PartBlockerLine, returned: number): number {
  return Math.max(line.consumedQty ?? 0, Number((line.qty - returned).toFixed(3)))
}

interface ReturnDemandChoiceProps {
  line: PartBlockerLine
  /** Null while the typed return quantity is not valid: no preview then. */
  returnQty: number | null
  value: boolean | null
  disabled: boolean
  onChange: (stillNeeded: boolean) => void
}

/** "Is the part still needed?" with what happens to the order line, before anything is booked (AUT-4402). */
export function ReturnDemandChoice({ line, returnQty, value, disabled, onChange }: ReturnDemandChoiceProps) {
  const { t } = useTranslation('workshop')

  function outcome(): string | null {
    if (value === null) return null
    if (value) return t('partBlockers.returnDialog.lineKeeps', { qty: formatNumber(line.qty) })
    if (returnQty === null) return null
    const next = quantityAfterReturn(line, returnQty)
    if (next <= 0) return t('partBlockers.returnDialog.lineRemoved')
    return t('partBlockers.returnDialog.lineNewQuantity', { qty: formatNumber(next) })
  }

  return (
    <fieldset role='radiogroup' aria-required='true' className='space-y-1.5' disabled={disabled}>
      <legend className={cn('mb-1.5 text-sm font-medium', REQUIRED_LABEL_CLASS)}>
        {t('partBlockers.returnDialog.demandLabel')}
      </legend>
      {[true, false].map((stillNeeded) => (
        <label
          key={String(stillNeeded)}
          className='flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary'
        >
          <input
            type='radio'
            name='return-staged-demand'
            className='h-4 w-4 shrink-0'
            checked={value === stillNeeded}
            onChange={() => onChange(stillNeeded)}
          />
          {stillNeeded ? t('partBlockers.returnDialog.stillNeeded') : t('partBlockers.returnDialog.notNeeded')}
        </label>
      ))}
      <p role='status' className='text-sm font-medium'>
        {outcome()}
      </p>
    </fieldset>
  )
}
