import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { badDebtTaxAccountInputId, type ProfileFieldErrors } from '../accounting-profile-field-validation'
import { ProfileInput } from '../accounting-profile-input'
import {
  BAD_DEBT_TAX_KEYS_BY_COUNTRY,
  findAccountingSystem,
  type BadDebtTaxAccountValues,
} from './accounting-profile-state'

type Values = { badDebtLossAccount: string; badDebtTaxAccounts: BadDebtTaxAccountValues }

function AccountInput({
  id,
  label,
  value,
  errors,
  onChange,
}: {
  id: string
  label: string
  value: string
  errors: ProfileFieldErrors
  onChange: (value: string) => void
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <ProfileInput
        errors={errors}
        id={id}
        className="min-h-11"
        inputMode="numeric"
        maxLength={9}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

/** Accounts the export books a written-off receivable on: the loss and its VAT correction per rate (AUT-4237). */
export function BadDebtAccountFields({
  profileCode,
  values,
  errors,
  onChange,
}: {
  profileCode: string
  values: Values
  errors: ProfileFieldErrors
  onChange: (patch: Partial<Values>) => void
}) {
  const { t } = useTranslation('settings')
  const system = findAccountingSystem(profileCode)
  if (!system) return null
  return (
    <div className="grid max-w-sm gap-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.badDebt.title')}</h3>
        <InfoHint label={t('legalEntities.profile.badDebt.infoAria')}>
          {t('legalEntities.profile.badDebt.info')}
        </InfoHint>
      </div>
      <AccountInput
        id="profile-bad-debt-loss-account"
        label={t('legalEntities.profile.badDebt.lossLabel')}
        value={values.badDebtLossAccount}
        errors={errors}
        onChange={(badDebtLossAccount) => onChange({ badDebtLossAccount })}
      />
      {BAD_DEBT_TAX_KEYS_BY_COUNTRY[system.country].map((key) => (
        <AccountInput
          key={key}
          id={badDebtTaxAccountInputId(key)}
          label={t(`legalEntities.profile.badDebt.taxLabels.${key}`)}
          value={values.badDebtTaxAccounts[key]}
          errors={errors}
          onChange={(value) =>
            onChange({ badDebtTaxAccounts: { ...values.badDebtTaxAccounts, [key]: value } })
          }
        />
      ))}
    </div>
  )
}
