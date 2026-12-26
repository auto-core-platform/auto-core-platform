import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TimeField } from '@/components/ui/time-field'

export type BringSettingsValues = { bringTimeDefault: string; bringLimitPerQuarter: string }

type Props = {
  value: BringSettingsValues
  disabled: boolean
  onChange: (patch: Partial<BringSettingsValues>) => void
}

/** AUT-4622: default bring time and cars received per quarter hour; empty keeps today's behaviour. */
export function WorkshopBringSettingsFields({ value, disabled, onChange }: Props) {
  const { t } = useTranslation('settings')
  const timeId = useId()
  const limitId = useId()
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={timeId}>{t('workshopHours.bringTimeDefault')}</Label>
        <TimeField
          id={timeId}
          aria-label={t('workshopHours.bringTimeDefault')}
          value={value.bringTimeDefault}
          disabled={disabled}
          onChange={(bringTimeDefault) => onChange({ bringTimeDefault })}
        />
        <p className="text-xs text-muted-foreground">{t('workshopHours.bringTimeHint')}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={limitId}>{t('workshopHours.bringLimit')}</Label>
        <Input
          id={limitId}
          inputMode="numeric"
          className="max-sm:min-h-11"
          value={value.bringLimitPerQuarter}
          disabled={disabled}
          onChange={(event) => onChange({ bringLimitPerQuarter: event.target.value.replace(/\D/g, '').slice(0, 2) })}
        />
        <p className="text-xs text-muted-foreground">{t('workshopHours.bringLimitHint')}</p>
      </div>
    </>
  )
}

/** Stored values as form text. */
export function bringSettingsForm(settings: {
  bringTimeDefault?: string | null
  bringLimitPerQuarter?: number | null
}): BringSettingsValues {
  return {
    bringTimeDefault: settings.bringTimeDefault ?? '',
    bringLimitPerQuarter: settings.bringLimitPerQuarter ? String(settings.bringLimitPerQuarter) : '',
  }
}

/** Empty (or 0) means "no default" / "no limit". */
export function bringSettingsPayload(values: BringSettingsValues) {
  return {
    bringTimeDefault: values.bringTimeDefault || null,
    bringLimitPerQuarter: Number(values.bringLimitPerQuarter) || null,
  }
}
