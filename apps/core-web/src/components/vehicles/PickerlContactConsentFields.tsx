import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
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

type PickerlContactConsentFieldsProps = {
  needsConsentReason: boolean
  noConsentReason: NoConsentReason | ''
  onNoConsentReasonChange: (value: NoConsentReason) => void
  phoneConsentAllowed: boolean
  revokeConsent: boolean
  onRevokeConsentChange: (value: boolean) => void
}

/** Phone-consent reason and revoke checkbox of the contact dialog. */
export function PickerlContactConsentFields({
  needsConsentReason,
  noConsentReason,
  onNoConsentReasonChange,
  phoneConsentAllowed,
  revokeConsent,
  onRevokeConsentChange,
}: PickerlContactConsentFieldsProps) {
  const { t } = useTranslation('vehicles')
  return (
    <>
          {needsConsentReason && (
            <div className="space-y-2">
              <Label htmlFor="pickerl-contact-no-consent-reason">
                {t('pickerlDue.contactDialog.noConsentReason')}
              </Label>
              <Select
                value={noConsentReason}
                onValueChange={(v) => onNoConsentReasonChange(v as NoConsentReason)}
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

              {noConsentReason === 'MARKETING_CALL_WITHOUT_CONSENT' && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-warning bg-card p-3 text-sm text-warning"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t('pickerlDue.contactDialog.marketingWithoutConsentWarning')}</span>
                </div>
              )}
            </div>
          )}

          {phoneConsentAllowed && (
            <div className="flex items-start gap-3 rounded-md border border-border p-3">
              <Checkbox
                id="pickerl-contact-revoke-consent"
                checked={revokeConsent}
                onCheckedChange={(checked) => onRevokeConsentChange(checked === true)}
              />
              <div className="space-y-1 leading-none">
                <Label htmlFor="pickerl-contact-revoke-consent" className="cursor-pointer">
                  {t('pickerlDue.contactDialog.revokeConsent')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t('pickerlDue.contactDialog.revokeConsentHint')}
                </p>
              </div>
            </div>
          )}

    </>
  )
}
