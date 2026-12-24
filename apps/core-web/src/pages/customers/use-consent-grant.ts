import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCustomerConsentTexts, useRecordConsentGrants, type CommunicationPreferencesResponse } from '@/api/customer-consent'
import { getErrorMessage } from '@/lib/error-utils'
import { toggleDeselected } from './consent-revoke'
import { selectedTexts, type GrantContact } from './consent-grant-model'

type Input = {
  customerId: string
  contact: GrantContact
  preferences: CommunicationPreferencesResponse | undefined
  open: boolean
  onDone: () => void
  onGranted?: () => void
}

/** State of the grant dialog: the template wording, the ticked pairs and the one save for all of them. */
export function useConsentGrant({ customerId, contact, preferences, open, onDone, onGranted }: Input) {
  const { t } = useTranslation('customers')
  const controllerId = preferences?.controller_legal_entity_id
  const texts = useCustomerConsentTexts(customerId, controllerId, open && Boolean(preferences))
  const record = useRecordConsentGrants(customerId)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const chosen = selectedTexts(texts.data?.texts ?? [], selected, contact)
  // One key per unchanged selection until it is saved: a retry after a lost answer is recognised by the server.
  const attempt = useRef<{ request: string; key: string } | null>(null)

  const idempotencyKey = (request: string) => {
    if (attempt.current?.request !== request) attempt.current = { request, key: `grant-${crypto.randomUUID()}` }
    return attempt.current.key
  }

  const close = () => {
    attempt.current = null
    setSelected(new Set())
    onDone()
  }

  const submit = async () => {
    const templateVersionId = texts.data?.templateVersionId
    if (!preferences || !templateVersionId || chosen.length === 0) return
    const grants = chosen.map(({ purpose, channel }) => ({ purpose, channel }))
    try {
      await record.mutateAsync({
        controller_legal_entity_id: preferences.controller_legal_entity_id,
        expected_revision: preferences.revision,
        idempotency_key: idempotencyKey(JSON.stringify([preferences.controller_legal_entity_id, templateVersionId, grants])),
        template_version_id: templateVersionId,
        grants,
      })
      toast.success(t('consent.saved'))
      close()
      onGranted?.()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('consent.failed')))
      void texts.refetch()
    }
  }

  return {
    texts,
    selected,
    chosen,
    toggle: (key: string) => setSelected((current) => toggleDeselected(current, key)),
    pending: record.isPending,
    submit,
    close,
  }
}
