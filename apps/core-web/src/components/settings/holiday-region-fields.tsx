import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HOLIDAY_SUBDIVISIONS, type HolidayCountry } from '@/components/settings/site-holiday-regions'

type HolidayRegionFieldsProps = {
  country: string
  region: string
  disabled: boolean
  onChange: (country: string, region: string) => void
}

export function HolidayRegionFields({ country, region, disabled, onChange }: HolidayRegionFieldsProps) {
  const { t } = useTranslation('settings')
  const regions = HOLIDAY_SUBDIVISIONS[country as HolidayCountry] ?? []

  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='workshop-country'>{t('workshopHours.holidayCountry')}</Label>
        <Select value={country} disabled={disabled} onValueChange={(value) => onChange(value, '')}>
          <SelectTrigger id='workshop-country'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='AT'>{t('workshopHours.countryAt')}</SelectItem>
            <SelectItem value='DE'>{t('workshopHours.countryDe')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className='space-y-2'>
        <Label htmlFor='workshop-subdivision'>{t('workshopHours.subdivision')}</Label>
        <Select
          value={region || 'none'}
          disabled={disabled}
          onValueChange={(value) => onChange(country, value === 'none' ? '' : value)}
        >
          <SelectTrigger id='workshop-subdivision'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='none'>{t('workshopHours.subdivisionNone')}</SelectItem>
            {regions.map((item) => (
              <SelectItem key={item.code} value={item.code}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  )
}
