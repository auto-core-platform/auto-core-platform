import { useState } from 'react'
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
}

/** State of the grant dialog: the template wording, the ticked pairs and the one save for all of them. */
export function useConsentGrant({ customerId, contact, preferences, open, onDone }: Input) {
  const { t } = useTranslation('customers')
  const controllerId = preferences?.controller_legal_entity_id
  const texts = useCustomerConsentTexts(customerId, controllerId, open && Boolean(preferences))
  const record = useRecordConsentGrants(customerId)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const chosen = selectedTexts(texts.data?.texts ?? [], selected, contact)

  const close = () => {
    setSelected(new Set())
    onDone()
  }

  const submit = async () => {
    const templateVersionId = texts.data?.templateVersionId
    if (!preferences || !templateVersionId || chosen.length === 0) return
    try {
      await record.mutateAsync({
        controller_legal_entity_id: preferences.controller_legal_entity_id,
        expected_revision: preferences.revision,
        idempotency_key: `grant-${Date.now()}`,
        template_version_id: templateVersionId,
        grants: chosen.map(({ purpose, channel }) => ({ purpose, channel })),
      })
      toast.success(t('consent.saved'))
      close()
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
