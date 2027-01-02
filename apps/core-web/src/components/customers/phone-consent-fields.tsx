import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'
import { getSessionInspectionContext } from '@/lib/i18n/inspection-wording'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** One version per wording: a German session shows and records the HU/AU text (AUT-4309). */
function consentTextVersion() {
  return getSessionInspectionContext() === 'huAu' ? 'huau-phone-v1' : 'pickerl-phone-v1'
}

/** Request fields of a consent the customer gives, with the wording exactly as shown. */
export function grantConsentFields(grant: boolean, wording: string, language: string) {
  if (!grant) return {}
  return {
    grant_phone_consent: true,
    phone_consent_text_version: consentTextVersion(),
    phone_consent_text_snapshot: wording,
    phone_consent_text_language: language.slice(0, 2),
  }
}

type ConsentFieldProps = {
  visible: boolean
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}

/** "Customer agrees to phone reminders"; only for users who may record consent. */
export function GrantConsentField({ visible, checked, onCheckedChange }: ConsentFieldProps) {
  const { t } = useInspectionTranslation('vehicles')
  const canRecordConsent = can(useAccess(), 'customer.consent.record')
  if (!visible || !canRecordConsent) return null
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3 max-sm:min-h-11">
      <Checkbox
        id="pickerl-contact-grant-consent"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="flex items-center gap-1 leading-none">
        <Label htmlFor="pickerl-contact-grant-consent" className="cursor-pointer">
          {t('pickerlDue.contactDialog.grantConsent')}
        </Label>
        <InfoHint label={t('pickerlDue.contactDialog.grantConsentInfoLabel')}>
          {t('pickerlDue.contactDialog.grantConsentWording')}
        </InfoHint>
      </div>
    </div>
  )
}

/** "Customer withdraws the phone consent". */
export function RevokeConsentField({ visible, checked, onCheckedChange }: ConsentFieldProps) {
  const { t } = useInspectionTranslation('vehicles')
  if (!visible) {
    return null
  }
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3 max-sm:min-h-11">
      <Checkbox
        id="pickerl-contact-revoke-consent"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="space-y-1 leading-none">
        <Label htmlFor="pickerl-contact-revoke-consent" className="cursor-pointer">
          {t('pickerlDue.contactDialog.revokeConsent')}
        </Label>
        <p className="text-xs text-muted-foreground">{t('pickerlDue.contactDialog.revokeConsentHint')}</p>
      </div>
    </div>
  )
}
