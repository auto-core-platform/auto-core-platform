import { useTranslation } from 'react-i18next'
import type { CreditCause } from '@/components/finance/use-credit-lines-form'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** AUT-4541: whether the credited goods are settled, or stay with the customer and are billed again. */
export function CreditCauseField({ cause, onChange }: { cause: CreditCause | null; onChange: (cause: CreditCause) => void }) {
  const { t } = useTranslation('finance')
  const isBillingError = cause === 'BILLING_ERROR'
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Label htmlFor="credit-cause" className={REQUIRED_LABEL_CLASS}>
          {t('creditNotes.createDialog.cause.label')}
        </Label>
        <InfoHint label={t('creditNotes.createDialog.cause.infoLabel')}>{t('creditNotes.createDialog.cause.infoText')}</InfoHint>
      </div>
      <Select value={cause ?? ''} onValueChange={(value: CreditCause) => onChange(value)}>
        <SelectTrigger id="credit-cause" aria-required aria-describedby={isBillingError ? 'credit-cause-effect' : undefined}>
          <SelectValue placeholder={t('creditNotes.createDialog.cause.placeholder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="GOODS">{t('creditNotes.createDialog.cause.goods')}</SelectItem>
          <SelectItem value="BILLING_ERROR">{t('creditNotes.createDialog.cause.billingError')}</SelectItem>
        </SelectContent>
      </Select>
      {isBillingError ? (
        <p id="credit-cause-effect" className="text-sm">
          {t('creditNotes.createDialog.cause.effect')}
        </p>
      ) : null}
    </div>
  )
}
