import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const PRESET_TIMEZONES = ['Europe/Vienna', 'Europe/Berlin', 'Europe/Zurich'] as const
type PresetTimezone = (typeof PRESET_TIMEZONES)[number]
const OTHER_VALUE = '__other__'

type WorkshopTimezoneFieldProps = {
  value: string
  disabled: boolean
  onChange: (timezone: string) => void
}

/** Timezone as a select with AT/DE/CH presets; any other stored zone stays editable under "Other…". */
export function WorkshopTimezoneField({ value, disabled, onChange }: WorkshopTimezoneFieldProps) {
  const { t } = useTranslation('settings')
  const presetLabel = (timezone: PresetTimezone) =>
    ({
      'Europe/Vienna': t('workshopHours.timezoneOptions.vienna'),
      'Europe/Berlin': t('workshopHours.timezoneOptions.berlin'),
      'Europe/Zurich': t('workshopHours.timezoneOptions.zurich'),
    })[timezone]
  const isPreset = (PRESET_TIMEZONES as readonly string[]).includes(value)
  const [otherChosen, setOtherChosen] = React.useState(false)
  const showOther = otherChosen || !isPreset

  return (
    <div className='space-y-2'>
      <Label htmlFor='workshop-timezone'>{t('workshopHours.timezone')}</Label>
      <Select
        value={showOther ? OTHER_VALUE : value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === OTHER_VALUE) {
            setOtherChosen(true)
            return
          }
          setOtherChosen(false)
          onChange(next)
        }}
      >
        <SelectTrigger id='workshop-timezone'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRESET_TIMEZONES.map((timezone) => (
            <SelectItem key={timezone} value={timezone}>
              {presetLabel(timezone)}
            </SelectItem>
          ))}
          <SelectItem value={OTHER_VALUE}>{t('workshopHours.timezoneOptions.other')}</SelectItem>
        </SelectContent>
      </Select>
      {showOther ? (
        <Input
          id='workshop-timezone-other'
          value={isPreset ? '' : value}
          disabled={disabled}
          aria-label={t('workshopHours.timezoneOtherLabel')}
          placeholder={t('workshopHours.timezoneOtherPlaceholder')}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
    </div>
  )
}
