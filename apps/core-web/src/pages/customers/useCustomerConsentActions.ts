import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordCommunicationEvent, type useCustomerCommunicationPreferences } from '@/api/customer-consent'
import { getErrorMessage } from '@/lib/error-utils'
import { grantedRevokeTargets, selectedRevokeTargets, toggleDeselected } from './consent-revoke'

/** Current consent text version; set by the system, never chosen by the user. */
const CONSENT_TEXT_VERSION = 'mkt-v1'

type Preferences = ReturnType<typeof useCustomerCommunicationPreferences>['data']

function failureMessage(error: unknown, fallback: string) {
  return getErrorMessage(error, fallback)
}

/** Grant and revoke dialogs of the consent panel: their form state and the recorded events. */
export function useCustomerConsentActions(
  customerId: string,
  contactEmail: string | null | undefined,
  preferences: Preferences,
  onGranted?: () => void,
) {
  const { t, i18n } = useTranslation('customers')
  const recordEvent = useRecordCommunicationEvent(customerId)
  const [grantOpen, setGrantOpen] = useState(false)
  const [revokeOpen, setRevokeOpenState] = useState(false)
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set())
  const [purpose, setPurpose] = useState('NEWSLETTER')
  const [textSnapshot, setTextSnapshot] = useState('')

  const submitGrant = async () => {
    if (!preferences || !textSnapshot.trim()) {
      toast.error(t('consent.textRequired'))
      return
    }
    try {
      await recordEvent.mutateAsync({
        controller_legal_entity_id: preferences.controller_legal_entity_id,
        expected_revision: preferences.revision,
        idempotency_key: `grant-${purpose}-${Date.now()}`,
        channel: 'EMAIL',
        purpose,
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        contact_address: contactEmail ?? undefined,
        text_version: CONSENT_TEXT_VERSION,
        text_language: i18n.language.slice(0, 2),
        text_snapshot: textSnapshot.trim(),
      })
      toast.success(t('consent.saved'))
      setGrantOpen(false)
      setTextSnapshot('')
      onGranted?.()
    } catch (error: unknown) {
      toast.error(failureMessage(error, t('consent.failed')))
    }
  }

  const revokeTargets = grantedRevokeTargets(preferences?.preferences)
  const selectedTargets = selectedRevokeTargets(revokeTargets, deselected)

  const setRevokeOpen = useCallback((open: boolean) => {
    if (open) setDeselected((current) => (current.size === 0 ? current : new Set()))
    setRevokeOpenState(open)
  }, [])

  /** One event per selected purpose and channel; each event bumps the revision, so the next one continues from the answer. */
  const submitRevoke = async () => {
    if (!preferences || selectedTargets.length === 0) return
    let revision = preferences.revision
    try {
      for (const target of selectedTargets) {
        const saved = (await recordEvent.mutateAsync({
          controller_legal_entity_id: preferences.controller_legal_entity_id,
          expected_revision: revision,
          idempotency_key: `revoke-${target.purpose}-${target.channel}-${Date.now()}`,
          channel: target.channel,
          purpose: target.purpose,
          status: 'REVOKED',
          source: 'PROFILE',
          contact_address: target.channel === 'EMAIL' ? (contactEmail ?? undefined) : undefined,
        })) as { revision?: number } | undefined
        revision = saved?.revision ?? revision + 1
      }
      toast.success(t('consent.revoked'))
      setRevokeOpen(false)
    } catch (error: unknown) {
      toast.error(failureMessage(error, t('consent.failed')))
    }
  }

  return {
    grantOpen,
    setGrantOpen,
    revokeOpen,
    setRevokeOpen,
    revokeTargets,
    selectedTargets,
    toggleRevokeTarget: (key: string) => setDeselected((current) => toggleDeselected(current, key)),
    purpose,
    setPurpose,
    textSnapshot,
    setTextSnapshot,
    isPending: recordEvent.isPending,
    submitGrant,
    submitRevoke,
  }
}
