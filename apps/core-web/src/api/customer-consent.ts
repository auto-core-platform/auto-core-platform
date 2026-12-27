import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { consentPreferencesKey } from './customer-consent-keys'
import { customerKeys } from './customers'
import type { components } from './generated/openapi'

export type ConsentTexts = components['schemas']['ConsentTextsResponseDto']
export type ConsentGrantsPayload = components['schemas']['RecordConsentGrantsDto']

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
  all: ['customer-consent'] as const,
  preferencesCustomer: consentPreferencesKey,
  preferences: (customerId: string, controllerLegalEntityId?: string | null) =>
    ['customer-consent', 'preferences', customerId, controllerLegalEntityId ?? null] as const,
  historyCustomer: (customerId: string) =>
    ['customer-consent', 'history', customerId] as const,
  history: (customerId: string, controllerLegalEntityId?: string | null) =>
    ['customer-consent', 'history', customerId, controllerLegalEntityId ?? null] as const,
  texts: (customerId: string, controllerLegalEntityId?: string | null) =>
    ['customer-consent', 'texts', customerId, controllerLegalEntityId ?? null] as const,
  newAddress: (customerId: string, field: string, address: string) =>
    ['customer-consent', 'new-address', customerId, field, address] as const,
  /** In the consent family, so a signature event or a privacy command re-reads the block too (AUT-4333). */
  advertisingBlock: (customerId: string) => ['customer-consent', 'advertising-block', customerId] as const,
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

function useInvalidateConsent(customerId: string) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: consentKeys.preferencesCustomer(customerId) }),
      queryClient.invalidateQueries({ queryKey: consentKeys.historyCustomer(customerId) }),
      queryClient.invalidateQueries({ queryKey: consentKeys.advertisingBlock(customerId) }),
      queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) }),
    ])
}

/** Wording and version of the published privacy declaration template; read when the grant dialog opens (AUT-2832). */
export function useCustomerConsentTexts(customerId: string, controllerLegalEntityId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: consentKeys.texts(customerId, controllerLegalEntityId),
    queryFn: () =>
      fetchJsonWithAuth<ConsentTexts>(
        `/api/customers/${customerId}/consent-texts${
          controllerLegalEntityId ? `?controller_legal_entity_id=${encodeURIComponent(controllerLegalEntityId)}` : ''
        }`,
        'Failed to load consent texts',
      ),
    enabled,
    staleTime: 0,
  })
}

export function useRecordConsentGrants(customerId: string) {
  const invalidate = useInvalidateConsent(customerId)
  return useMutation({
    mutationKey: [...consentKeys.all, 'record-grants'],
    mutationFn: (body: ConsentGrantsPayload) =>
      fetchJsonWithAuth<unknown>(`/api/customers/${customerId}/consent-grants`, 'Failed to record consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    // Also after a failure (stale revision, lost answer). Awaited, so the next save sends the current revision.
    onSettled: () => invalidate(),
  })
}

export function useRecordCommunicationEvent(customerId: string) {
  const invalidate = useInvalidateConsent(customerId)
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
      void invalidate()
    },
  })
}

export type NewAddressField = components['schemas']['ConfirmNewAddressConsentDto']['field']
export type NewAddressConsent = components['schemas']['NewAddressConsentResponseDto']

/** Consents of an earlier address that do not count for the saved one (AUT-4700). Read once per asked address. */
export function useNewAddressConsent(customerId: string, field: NewAddressField, address: string) {
  return useQuery({
    queryKey: consentKeys.newAddress(customerId, field, address),
    queryFn: () =>
      fetchJsonWithAuth<NewAddressConsent>(
        `/api/customers/${customerId}/new-address-consent?field=${field}`,
        'Failed to load consents',
      ),
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

export function useConfirmNewAddressConsent(customerId: string) {
  const invalidate = useInvalidateConsent(customerId)
  return useMutation({
    mutationKey: [...consentKeys.all, 'confirm-new-address'],
    mutationFn: (body: components['schemas']['ConfirmNewAddressConsentDto']) =>
      fetchJsonWithAuth<unknown>(`/api/customers/${customerId}/new-address-consent`, 'Failed to record consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSettled: () => invalidate(),
  })
}
