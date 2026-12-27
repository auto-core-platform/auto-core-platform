import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fiscalModeBlocker, type SellerFormState } from './seller-form-state'

type Props = {
  country: 'AT' | 'DE'
  form: Pick<SellerFormState, 'rksvMode' | 'vatTaxation'>
  onModeChange: (value: LegalEntityRecord['rksv_mode']) => void
  onTaxationChange: (value: SellerFormState['vatTaxation']) => void
}

/** The fiscal mode of a legal entity; ACP with TSE also asks how the company is taxed (AUT-4488). */
export function FiscalModeFields({ country, form, onModeChange, onTaxationChange }: Props) {
  const { t } = useTranslation('settings')
  const blocker = fiscalModeBlocker(form)
  return (
    <>
      <div className="grid gap-2 md:col-span-2">
        <Label htmlFor="seller-rksv-mode">
          {country === 'DE' ? t('legalEntities.seller.fields.rksvModeDe') : t('legalEntities.seller.fields.rksvMode')}
        </Label>
        <Select value={form.rksvMode} onValueChange={(value) => onModeChange(value as LegalEntityRecord['rksv_mode'])}>
          <SelectTrigger id="seller-rksv-mode" className="max-sm:min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="OFF">{t('legalEntities.seller.rksv.off')}</SelectItem>
            <SelectItem value="UNKNOWN">{t('legalEntities.seller.rksv.unknown')}</SelectItem>
            <SelectItem value="REQUIRED_EXTERNAL_KASSE">{t('legalEntities.seller.rksv.externalKasse')}</SelectItem>
            {country === 'AT' || form.rksvMode === 'REQUIRED_ACP_RKSV' ? (
              <SelectItem value="REQUIRED_ACP_RKSV" disabled>
                {t('legalEntities.seller.rksv.acpRksv')}
              </SelectItem>
            ) : null}
            {country === 'DE' ? (
              <SelectItem value="REQUIRED_ACP_TSE">{t('legalEntities.seller.rksv.acpTse')}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>

      {form.rksvMode === 'REQUIRED_ACP_TSE' ? (
        <div className="grid gap-2 md:col-span-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="seller-vat-taxation" className={REQUIRED_LABEL_CLASS}>
              {t('legalEntities.seller.taxation.label')}
            </Label>
            <InfoHint label={t('legalEntities.seller.taxation.hintLabel')}>
              {t('legalEntities.seller.taxation.info')}
            </InfoHint>
          </div>
          <Select
            value={form.vatTaxation}
            onValueChange={(value) => onTaxationChange(value as SellerFormState['vatTaxation'])}
          >
            <SelectTrigger id="seller-vat-taxation" aria-required className="max-sm:min-h-11">
              <SelectValue placeholder={t('legalEntities.seller.taxation.placeholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AGREED">{t('legalEntities.seller.taxation.agreed')}</SelectItem>
              <SelectItem value="RECEIVED">{t('legalEntities.seller.taxation.received')}</SelectItem>
            </SelectContent>
          </Select>
          {blocker ? (
            <p role="alert" className="text-xs text-destructive">
              {t(`legalEntities.seller.taxation.${blocker}`)}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
