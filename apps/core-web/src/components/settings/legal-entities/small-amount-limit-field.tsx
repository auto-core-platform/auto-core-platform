import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LegalEntityRecord } from '@/api/site-admin'
import { parseSmallAmountLimit, STATUTORY_SMALL_AMOUNT_LIMITS } from './small-amount-limit'

/** AUT-3368: own limit for sales without customer data; the business may only lower the statutory one. */
export function SmallAmountLimitField({
  country,
  value,
  onChange,
}: {
  country: LegalEntityRecord['country_iso']
  value: string
  onChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation('settings')
  const invalid = parseSmallAmountLimit(value, country, i18n.language) === undefined
  const max = STATUTORY_SMALL_AMOUNT_LIMITS[country]
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="seller-small-amount-limit">{t('legalEntities.seller.fields.smallAmountLimit')}</Label>
        <InfoHint label={t('legalEntities.seller.smallAmountLimitInfoAria')}>
          {t('legalEntities.seller.smallAmountLimitInfo', { max })}
        </InfoHint>
      </div>
      <Input
        id="seller-small-amount-limit"
        inputMode="decimal"
        className="max-sm:min-h-11"
        placeholder={String(max)}
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? 'seller-small-amount-limit-error' : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid ? (
        <p id="seller-small-amount-limit-error" role="alert" className="text-xs text-destructive">
          {t('legalEntities.seller.errors.smallAmountLimit', { max })}
        </p>
      ) : null}
    </div>
  )
}
