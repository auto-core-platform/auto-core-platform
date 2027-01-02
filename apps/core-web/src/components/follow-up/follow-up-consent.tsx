import { useState } from 'react'
import { GrantConsentField, RevokeConsentField, grantConsentFields } from '@/components/customers/phone-consent-fields'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'

/**
 * The consent line of the "Nachfassen" dialog, the same as in the Pickerl contact dialog: give it while there is
 * none, withdraw it while there is one. `allowed` undefined: the subject records no consent. With a contact ban
 * (`banned`) giving is not offered, as in the Pickerl dialog: the API refuses it and would drop the whole result.
 */
export function useFollowUpConsent(allowed: boolean | undefined, banned = false) {
  const { t, i18n } = useInspectionTranslation('vehicles')
  const [grant, setGrant] = useState(false)
  const [revoke, setRevoke] = useState(false)
  return {
    fields: {
      ...grantConsentFields(grant, t('pickerlDue.contactDialog.grantConsentWording'), i18n.language),
      ...(revoke ? { revoke_phone_consent: true } : {}),
    },
    element:
      allowed === undefined ? null : (
        <>
          <GrantConsentField visible={!allowed && !banned} checked={grant} onCheckedChange={setGrant} />
          <RevokeConsentField visible={allowed} checked={revoke} onCheckedChange={setRevoke} />
        </>
      ),
  }
}
