import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

function adapterName(t: TFunction<'settings'>, value: string): string {
  switch (value) {
    case 'sandbox-vehicle-identity':
      return t('vehicleData.catalog.adapterNames.sandbox-vehicle-identity')
    case 'sandbox-aftermarket-parts':
      return t('vehicleData.catalog.adapterNames.sandbox-aftermarket-parts')
    case 'sandbox-aftermarket-labor':
      return t('vehicleData.catalog.adapterNames.sandbox-aftermarket-labor')
    default:
      return value
  }
}

export function VehicleDataAdapterSelect({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: string
  options: readonly { value: string }[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value || '__none__'}
        disabled={disabled}
        onValueChange={(nextValue) => onChange(nextValue === '__none__' ? '' : nextValue)}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={t('vehicleData.catalog.notConfigured')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='__none__'>{t('vehicleData.catalog.notConfigured')}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {adapterName(t, option.value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
