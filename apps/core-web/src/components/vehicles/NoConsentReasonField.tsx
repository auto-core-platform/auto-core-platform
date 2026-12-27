import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { RequiredFieldError } from '@/components/follow-up/RequiredFieldError'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { RecordPickerlContactInput } from '@/api/vehicles'

type NoConsentReason = NonNullable<RecordPickerlContactInput['no_consent_reason']>

const ERROR_ID = 'pickerl-contact-no-consent-reason-error'

/** Reason for a phone contact without phone consent, with the marketing-call warning. */
export function NoConsentReasonField({
  value,
  onChange,
  attempted,
}: {
  value: NoConsentReason | ''
  onChange: (value: NoConsentReason) => void
  /** True after a submit attempt: an empty field is then marked. */
  attempted: boolean
}) {
  const { t } = useTranslation('vehicles')
  const invalid = attempted && !value
  return (
    <div className="space-y-2">
      <Label htmlFor="pickerl-contact-no-consent-reason" className={REQUIRED_LABEL_CLASS}>
        {t('pickerlDue.contactDialog.noConsentReason')}
      </Label>
      <Select
        value={value}
        onValueChange={(v) => onChange(v as NoConsentReason)}
      >
        <SelectTrigger
          id="pickerl-contact-no-consent-reason"
          aria-required
          aria-invalid={invalid}
          aria-describedby={invalid ? ERROR_ID : undefined}
          className="max-sm:min-h-11 aria-invalid:border-destructive"
        >
          <SelectValue
            placeholder={t('pickerlDue.contactDialog.noConsentReasonPlaceholder')}
          />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="CUSTOMER_CALLED">
            {t('pickerlDue.contactDialog.reasons.CUSTOMER_CALLED')}
          </SelectItem>
          <SelectItem value="ACTIVE_ORDER">
            {t('pickerlDue.contactDialog.reasons.ACTIVE_ORDER')}
          </SelectItem>
          <SelectItem value="MARKETING_CALL_WITHOUT_CONSENT">
            {t('pickerlDue.contactDialog.reasons.MARKETING_CALL_WITHOUT_CONSENT')}
          </SelectItem>
        </SelectContent>
      </Select>
      <RequiredFieldError
        id={ERROR_ID}
        message={invalid ? t('pickerlDue.contactDialog.noConsentReasonRequired') : undefined}
      />

      {value === 'MARKETING_CALL_WITHOUT_CONSENT' && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-warning bg-card p-3 text-sm text-warning"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t('pickerlDue.contactDialog.marketingWithoutConsentWarning')}</span>
        </div>
      )}
    </div>
  )
}
