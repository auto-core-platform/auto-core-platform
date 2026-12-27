import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { SellerFormState } from './seller-form-state'

type Props = {
  country: 'AT' | 'DE'
  form: Pick<SellerFormState, 'registrationNumber' | 'registrationCourt'>
  onNumberChange: (value: string) => void
  onCourtChange: (value: string) => void
}

/** The company register: Firmenbuch in Austria, Handelsregister in Germany (AUT-3417). */
export function RegistrationFields({ country, form, onNumberChange, onCourtChange }: Props) {
  const { t } = useTranslation('settings')
  const german = country === 'DE'
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="seller-registration-number">
          {german
            ? t('legalEntities.seller.fields.registrationNumberDe')
            : t('legalEntities.seller.fields.registrationNumber')}
        </Label>
        <Input
          id="seller-registration-number"
          className="max-sm:min-h-11"
          placeholder={german ? t('legalEntities.seller.fields.registrationNumberDePlaceholder') : undefined}
          value={form.registrationNumber}
          onChange={(event) => onNumberChange(event.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="seller-registration-court">
          {german
            ? t('legalEntities.seller.fields.registrationCourtDe')
            : t('legalEntities.seller.fields.registrationCourt')}
        </Label>
        <Input
          id="seller-registration-court"
          className="max-sm:min-h-11"
          value={form.registrationCourt}
          onChange={(event) => onCourtChange(event.target.value)}
        />
      </div>
    </>
  )
}
