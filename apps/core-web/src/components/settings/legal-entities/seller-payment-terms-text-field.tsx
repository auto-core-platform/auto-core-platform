import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { conflictingDayCount } from './payment-terms-text'

function standardTextDays(value: string): number | null {
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : null
}

/** Own payment text; empty prints the standard text (shown as placeholder). */
export function SellerPaymentTermsTextField({
  value,
  termDays,
  onChange,
}: {
  value: string
  termDays: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  const days = standardTextDays(termDays)
  const named = conflictingDayCount(value, termDays)
  const standardText =
    days === null
      ? undefined
      : days === 0
        ? t('legalEntities.seller.paymentText.standardImmediate')
        : t('legalEntities.seller.paymentText.standard', { count: days })
  return (
    <div className="grid content-start gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="seller-payment-text">{t('legalEntities.seller.fields.paymentTermsText')}</Label>
        <InfoHint label={t('legalEntities.seller.paymentText.infoAria')}>
          {t('legalEntities.seller.paymentText.info')}
        </InfoHint>
      </div>
      <Textarea
        id="seller-payment-text"
        className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        placeholder={standardText}
        aria-describedby={named === null ? undefined : 'seller-payment-text-conflict'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {named === null ? null : (
        <p id="seller-payment-text-conflict" role="status" className="text-xs text-destructive">
          {t('legalEntities.seller.paymentText.conflict', { count: named, term: Number(termDays) })}
        </p>
      )}
    </div>
  )
}
