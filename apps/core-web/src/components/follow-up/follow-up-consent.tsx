import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GrantConsentField, RevokeConsentField, grantConsentFields } from '@/components/customers/phone-consent-fields'

/**
 * The consent line of the "Nachfassen" dialog, the same as in the Pickerl contact dialog: give it while there is
 * none, withdraw it while there is one. `allowed` undefined: the subject records no consent.
 */
export function useFollowUpConsent(allowed: boolean | undefined) {
  const { t, i18n } = useTranslation('vehicles')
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
          <GrantConsentField visible={!allowed} checked={grant} onCheckedChange={setGrant} />
          <RevokeConsentField visible={allowed} checked={revoke} onCheckedChange={setRevoke} />
        </>
      ),
  }
}
