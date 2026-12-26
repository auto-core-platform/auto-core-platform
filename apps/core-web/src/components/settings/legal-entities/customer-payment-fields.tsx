import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ProfileFieldErrors } from '../accounting-profile-field-validation'
import { ProfileInput } from '../accounting-profile-input'
import { findAccountingSystem, type CustomerPaymentFormValues } from './accounting-profile-state'

const SOURCES = ['ACP', 'BANK_STATEMENT'] as const

/** AUT-4531: where customer bank payments are booked from, and the accounts they are booked against. */
export function CustomerPaymentFields({
  profileCode,
  values,
  errors: fieldErrors,
  onChange,
}: {
  profileCode: string
  values: CustomerPaymentFormValues
  errors: ProfileFieldErrors
  onChange: (patch: Partial<CustomerPaymentFormValues>) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.customerPayments.title')}</h3>
        <InfoHint label={t('legalEntities.profile.customerPayments.infoAria')}>
          {t('legalEntities.profile.customerPayments.info')}
        </InfoHint>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="profile-customer-payment-source">{t('legalEntities.profile.customerPayments.sourceLabel')}</Label>
          <Select
            value={values.customerPaymentSource === '' ? undefined : values.customerPaymentSource}
            onValueChange={(customerPaymentSource) => onChange({ customerPaymentSource })}
          >
            <SelectTrigger id="profile-customer-payment-source" className="min-h-11 sm:max-w-sm">
              <SelectValue placeholder={t('legalEntities.profile.customerPayments.placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {SOURCES.map((source) => (
                <SelectItem key={source} value={source}>
                  {t(`legalEntities.profile.customerPayments.sources.${source}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {values.customerPaymentSource === 'ACP' ? (
          <div className="grid gap-2">
            <Label htmlFor="profile-customer-payment-account">{t('legalEntities.profile.customerPayments.paymentAccountLabel')}</Label>
            <ProfileInput errors={fieldErrors} id="profile-customer-payment-account" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={values.customerPaymentAccount} onChange={(event) => onChange({ customerPaymentAccount: event.target.value })} />
          </div>
        ) : null}
        <div className="grid gap-2">
          <Label htmlFor="profile-customer-offset-account">{t('legalEntities.profile.customerPayments.offsetAccountLabel')}</Label>
          <ProfileInput errors={fieldErrors} id="profile-customer-offset-account" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={values.customerOffsetAccount} onChange={(event) => onChange({ customerOffsetAccount: event.target.value })} />
        </div>
      </div>
    </div>
  )
}
