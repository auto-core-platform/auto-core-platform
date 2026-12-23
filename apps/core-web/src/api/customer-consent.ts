import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { customerKeys } from './customers'
import { CUSTOMER_CONSENT_QUERY_ROOT } from './customer-consent-query-root'

export type CommunicationPreferenceRow = {
  channel: string
  purpose: string
  effective_status: string | null
  allowed: boolean
  reason: string
  source?: string | null
  signature_request_id?: string | null
}

export type CommunicationPreferencesResponse = {
  customer_id: string
  controller_legal_entity_id: string
  controller_legal_entity_name?: string | null
  revision: number
  processing_status: string
  preferences: CommunicationPreferenceRow[]
}

export type CommunicationEventSummary = {
  id: string
  channel: string
  purpose: string
  status: string
  sequence: number
  recorded_at: string
  occurred_at: string
  source: string
  revoked_at: string | null
  text_version?: string | null
  text_snapshot?: string | null
  signature_request_id?: string | null
  has_contact_point?: boolean
}

export const consentKeys = {
  all: [CUSTOMER_CONSENT_QUERY_ROOT] as const,
  preferencesCustomer: (customerId: string) =>
    ['customer-consent', 'preferences', customerId] as const,
  preferences: (customerId: string, controllerLegalEntityId?: string | null) =>
    ['customer-consent', 'preferences', customerId, controllerLegalEntityId ?? null] as const,
  historyCustomer: (customerId: string) =>
    ['customer-consent', 'history', customerId] as const,
  history: (customerId: string, controllerLegalEntityId?: string | null) =>
    ['customer-consent', 'history', customerId, controllerLegalEntityId ?? null] as const,
}

function buildConsentUrl(
  customerId: string,
  endpoint: 'communication-preferences' | 'communication-history',
  controllerLegalEntityId?: string | null,
) {
  const base = `/api/customers/${customerId}/${endpoint}`
  if (!controllerLegalEntityId) {
    return base
  }
  return `${base}?controller_legal_entity_id=${encodeURIComponent(controllerLegalEntityId)}`
}

export function useCustomerCommunicationPreferences(
  customerId: string,
  controllerLegalEntityId?: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: consentKeys.preferences(customerId, controllerLegalEntityId),
    queryFn: () =>
      fetchJsonWithAuth<CommunicationPreferencesResponse>(
        buildConsentUrl(customerId, 'communication-preferences', controllerLegalEntityId),
        'Failed to load communication preferences',
      ),
    enabled: Boolean(customerId) && enabled,
  })
}

export function useCustomerCommunicationHistory(
  customerId: string,
  controllerLegalEntityId?: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: consentKeys.history(customerId, controllerLegalEntityId),
    queryFn: async () => {
      const payload = await fetchJsonWithAuth<{ data: CommunicationEventSummary[] }>(
        buildConsentUrl(customerId, 'communication-history', controllerLegalEntityId),
        'Failed to load communication history',
      )
      return payload.data
    },
    enabled: Boolean(customerId) && enabled,
  })
}

export function useRecordCommunicationEvent(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...consentKeys.all, 'record-event'],
    mutationFn: (body: Record<string, unknown>) =>
      fetchJsonWithAuth<unknown>(
        `/api/customers/${customerId}/communication-events`,
        'Failed to record communication event',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: consentKeys.preferencesCustomer(customerId) })
      void queryClient.invalidateQueries({ queryKey: consentKeys.historyCustomer(customerId) })
      void queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
    },
  })
}
