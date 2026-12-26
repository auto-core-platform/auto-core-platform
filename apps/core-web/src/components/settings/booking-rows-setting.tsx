import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { findAccountingSystem } from './legal-entities/accounting-profile-state'

/** AUT-2904: per-company switch between grouped booking rows (default) and one row per line. */
export function BookingRowsSetting({
  profileCode,
  checked,
  onChange,
}: {
  profileCode: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="rounded-md border border-border px-4 py-2">
      <div className="flex items-center gap-2">
        <Checkbox
          id="profile-booking-rows-per-line"
          aria-describedby="profile-booking-rows-per-line-note"
          checked={checked}
          onCheckedChange={(next) => onChange(next === true)}
        />
        <Label htmlFor="profile-booking-rows-per-line" className="flex min-h-11 items-center">
          {t('legalEntities.profile.bookingRows.label')}
        </Label>
      </div>
      <p id="profile-booking-rows-per-line-note" className="text-sm text-muted-foreground">
        {t('legalEntities.profile.bookingRows.note')}
      </p>
    </div>
  )
}
