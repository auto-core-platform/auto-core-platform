import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { RecordPickerlContactInput } from '@/api/vehicles'

type NoConsentReason = NonNullable<RecordPickerlContactInput['no_consent_reason']>

/** Reason for a phone contact without phone consent, with the marketing-call warning. */
export function NoConsentReasonField({
  value,
  onChange,
}: {
  value: NoConsentReason | ''
  onChange: (value: NoConsentReason) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
        <div className="space-y-2">
          <Label htmlFor="pickerl-contact-no-consent-reason">
            {t('pickerlDue.contactDialog.noConsentReason')}
          </Label>
          <Select
            value={value}
            onValueChange={(v) => onChange(v as NoConsentReason)}
          >
            <SelectTrigger id="pickerl-contact-no-consent-reason" className="max-sm:min-h-11">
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
