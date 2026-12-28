import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'

/** "Nicht ablesbar" next to km or fuel (AUT-3912). */
export function UnreadableCheckbox({ name, checked, onChange, disabled }: {
  name: 'odometer' | 'fuel'
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const { t } = useTranslation('workshop')
  return (
    <label className="flex min-h-11 w-fit items-center gap-2 text-sm">
      <Checkbox
        aria-label={name === 'odometer' ? t('orderIntake.unreadableOdometer') : t('orderIntake.unreadableFuel')}
        data-testid={`unreadable-${name}`}
        data-action-exempt="ui-state"
        disabled={disabled}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      {t('orderIntake.unreadable')}
    </label>
  )
}
