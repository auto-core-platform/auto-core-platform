import { useTranslation } from 'react-i18next'

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { todayInputValue } from '@/lib/date-utils'

import { EXPIRY_CHOICES, type ExpiryChoice } from './api-key-expiry'

type ApiKeyExpiryPickerProps = {
  idPrefix: string
  choice: ExpiryChoice
  customDate: string
  onChoiceChange: (choice: ExpiryChoice) => void
  onCustomDateChange: (date: string) => void
}

/** Expiry of an API key: 3/6/12 months or a date; "unbefristet" is a deliberate extra choice. */
export function ApiKeyExpiryPicker({
  idPrefix,
  choice,
  customDate,
  onChoiceChange,
  onCustomDateChange,
}: ApiKeyExpiryPickerProps) {
  const { t } = useTranslation('settings')

  return (
    <fieldset className='space-y-2'>
      <legend className='text-sm font-medium'>{t('apiKeys.expiry.legend')}</legend>
      <ToggleGroup
        type='single'
        variant='outline'
        className='flex-wrap'
        value={choice}
        onValueChange={(value) => {
          if (value) onChoiceChange(value as ExpiryChoice)
        }}
      >
        {EXPIRY_CHOICES.map((option) => (
          <ToggleGroupItem key={option} value={option} className='h-11 sm:h-9'>
            {t(`apiKeys.expiry.choices.${option}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {choice === 'custom' ? (
        <div className='space-y-2'>
          <Label htmlFor={`${idPrefix}-expires`}>{t('apiKeys.expiry.customDate')}</Label>
          <Input
            id={`${idPrefix}-expires`}
            type='date'
            min={todayInputValue()}
            value={customDate}
            onChange={(event) => onCustomDateChange(event.target.value)}
          />
        </div>
      ) : null}
      {choice === 'never' ? (
        <p className='text-xs text-muted-foreground'>{t('apiKeys.expiry.neverNote')}</p>
      ) : null}
    </fieldset>
  )
}
