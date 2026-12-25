import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'

/** AUT-4535: per-company switch for date of supply and tax period in the DATEV file. */
export function DatevSupplyPeriodSetting({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="rounded-md border border-border px-4 py-2">
      <div className="flex items-center gap-2">
        <Checkbox
          id="profile-datev-supply-period"
          aria-describedby="profile-datev-supply-period-note"
          checked={checked}
          onCheckedChange={(next) => onChange(next === true)}
        />
        <Label htmlFor="profile-datev-supply-period" className="flex min-h-11 items-center">
          {t('legalEntities.profile.datev.supplyPeriod.label')}
        </Label>
        <InfoHint label={t('legalEntities.profile.datev.supplyPeriod.infoAria')}>
          {t('legalEntities.profile.datev.supplyPeriod.info')}
        </InfoHint>
      </div>
      <p id="profile-datev-supply-period-note" className="text-sm text-muted-foreground">
        {t('legalEntities.profile.datev.supplyPeriod.note')}
      </p>
    </div>
  )
}
