import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { formatHours } from '@/lib/format'

const EXAMPLE_AW = 12

/** Parses a concern override: empty = fall back to the tenant default (null), invalid = undefined. */
export function parseConcernAwMinutes(value: string): number | null | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  return parsed >= 1 ? parsed : undefined
}

export function AwMinutesExample({ minutes, testId }: { minutes: number; testId?: string }) {
  const { t } = useTranslation('settings')
  if (!Number.isInteger(minutes) || minutes < 1) return null
  const hours = formatHours((EXAMPLE_AW * minutes) / 60, '')

  return (
    <p className='text-xs text-muted-foreground' data-testid={testId}>
      {t('vehicleData.catalog.awExample', { minutes, aw: EXAMPLE_AW, hours })}
    </p>
  )
}

type ConcernAwMinutesFieldProps = {
  id: string
  value: string
  tenantDefault: number
  disabled: boolean
  onChange: (value: string) => void
}

export function ConcernAwMinutesField({
  id,
  value,
  tenantDefault,
  disabled,
  onChange,
}: ConcernAwMinutesFieldProps) {
  const { t } = useTranslation('settings')
  const parsed = parseConcernAwMinutes(value)
  const effective = parsed ?? (parsed === null ? tenantDefault : 0)

  return (
    <div className='space-y-2'>
      <label htmlFor={id} className='text-sm font-medium'>
        {t('vehicleData.oemConcerns.awMinutes')}
      </label>
      <Input
        id={id}
        type='number'
        inputMode='numeric'
        min={1}
        step={1}
        disabled={disabled}
        value={value}
        placeholder={t('vehicleData.oemConcerns.awMinutesPlaceholder', { minutes: tenantDefault })}
        onChange={(event) => onChange(event.target.value)}
      />
      <AwMinutesExample minutes={effective} testId={`${id}-example`} />
    </div>
  )
}
