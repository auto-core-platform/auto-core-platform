import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { DENOMINATIONS, denominationLabel } from './denominations'

export function DenominationFields({
  counts,
  onChange,
}: {
  counts: Record<number, string>
  onChange: (counts: Record<number, string>) => void
}) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label={t('closing.denominations')}>
      {DENOMINATIONS.map((cents) => (
        <label key={cents} htmlFor={`${id}-${cents}`} className="flex items-center gap-2 text-sm">
          <span className="w-16 shrink-0 text-right tabular-nums">{denominationLabel(cents)}</span>
          <Input
            id={`${id}-${cents}`}
            className="min-h-11"
            inputMode="numeric"
            value={counts[cents] ?? ''}
            onChange={(event) => onChange({ ...counts, [cents]: event.target.value })}
          />
        </label>
      ))}
    </div>
  )
}
