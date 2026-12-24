import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import {
  BUSINESS_TAX_BASES,
  VEHICLE_TYPES,
  needsSellerInvoiceNumber,
  purchaseSaleScheme,
  type PurchaseTaxForm,
} from './purchase-tax'

type Props = {
  form: PurchaseTaxForm
  /** Vendor or business customer: only they are asked for the tax case. */
  business: boolean
  typeDisabled: boolean
  answerDisabled: boolean
  onChange: (patch: Partial<PurchaseTaxForm>) => void
}

function BusinessTaxCase({ form, answerDisabled, onChange }: Pick<Props, 'form' | 'answerDisabled' | 'onChange'>) {
  const { t } = useTranslation('vehicleStock')
  const invoiceRequired = needsSellerInvoiceNumber(form.tax_basis)
  return (
    <>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.tax.basis')} *</span>
        <select
          className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
          aria-required="true"
          disabled={answerDisabled}
          value={form.tax_basis}
          onChange={(event) => onChange({ tax_basis: event.target.value as PurchaseTaxForm['tax_basis'] })}
        >
          <option value="">{t('purchase.tax.basisPlaceholder')}</option>
          {BUSINESS_TAX_BASES.map((basis) => (
            <option key={basis} value={basis}>
              {t(`purchase.tax.bases.${basis}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">
          {t('purchase.tax.invoiceNumber')}
          {invoiceRequired ? ' *' : ''}
        </span>
        <Input
          className="max-sm:min-h-11"
          aria-required={invoiceRequired}
          maxLength={100}
          disabled={answerDisabled}
          value={form.seller_invoice_number}
          onChange={(event) => onChange({ seller_invoice_number: event.target.value })}
        />
      </label>
    </>
  )
}

/** AUT-3579: vehicle type and tax case of the purchase, plus the tax type the sale will use. */
export function PurchaseTaxFields({ form, business, typeDisabled, answerDisabled, onChange }: Props) {
  const { t } = useTranslation('vehicleStock')
  const scheme = purchaseSaleScheme(form, business)
  return (
    <div className="grid gap-4 md:col-span-2 md:grid-cols-2" data-testid="purchase-tax-fields">
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.tax.vehicleType')}</span>
        <select
          className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
          disabled={typeDisabled}
          value={form.inventory_role}
          onChange={(event) =>
            onChange({ inventory_role: event.target.value as PurchaseTaxForm['inventory_role'] })
          }
        >
          {VEHICLE_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`purchase.tax.types.${type}`)}
            </option>
          ))}
        </select>
      </label>
      {business ? <BusinessTaxCase form={form} answerDisabled={answerDisabled} onChange={onChange} /> : null}
      <div className="flex items-center gap-2 text-sm md:col-span-2">
        {scheme ? (
          <span role="status" data-testid="purchase-sale-scheme">
            {t('purchase.tax.saleScheme', { scheme: t(`tax.${scheme}`) })}
          </span>
        ) : null}
        <InfoHint label={t('purchase.tax.hintLabel')}>
          {t('purchase.tax.info')}
        </InfoHint>
      </div>
      {form.inventory_role === 'NEW' ? (
        <p className="text-sm text-muted-foreground md:col-span-2">{t('purchase.tax.novaHint')}</p>
      ) : null}
    </div>
  )
}
