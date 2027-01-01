import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { findAccountingSystem } from './accounting-profile-state'

type Values = { badDebtLossAccount: string; badDebtTaxAccount: string }

const FIELDS = [
  { key: 'badDebtLossAccount', id: 'profile-bad-debt-loss-account', label: 'legalEntities.profile.badDebt.lossLabel' },
  { key: 'badDebtTaxAccount', id: 'profile-bad-debt-tax-account', label: 'legalEntities.profile.badDebt.taxLabel' },
] as const

/** Accounts the export books a written-off receivable on: the loss and its VAT correction (AUT-4237). */
export function BadDebtAccountFields({
  profileCode,
  values,
  onChange,
}: {
  profileCode: string
  values: Values
  onChange: (patch: Partial<Values>) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="grid max-w-sm gap-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.badDebt.title')}</h3>
        <InfoHint label={t('legalEntities.profile.badDebt.infoAria')}>
          {t('legalEntities.profile.badDebt.info')}
        </InfoHint>
      </div>
      {FIELDS.map((field) => (
        <div key={field.key} className="grid gap-2">
          <Label htmlFor={field.id}>{t(field.label)}</Label>
          <Input
            id={field.id}
            className="min-h-11"
            inputMode="numeric"
            pattern="[0-9]{1,9}"
            maxLength={9}
            value={values[field.key]}
            onChange={(event) => onChange({ [field.key]: event.target.value })}
          />
        </div>
      ))}
    </div>
  )
}
