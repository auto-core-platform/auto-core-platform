import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'

export type PrivacyTemplate = components['schemas']['PrivacyTemplateDto']
export type PrivacyVersion = components['schemas']['PrivacyTemplateVersionDto']
export type PrivacyManifestEntry = components['schemas']['PrivacyManifestEntryDto']
export type PrivacyCheck = components['schemas']['PrivacyCheckResultDto']
export type PrivacyPdfField = components['schemas']['PrivacyPdfFieldDto']
export type PrivacyCustomerType = PrivacyTemplate['customerType']
export type PrivacyUpdatePayload = components['schemas']['UpdatePrivacyTemplateVersionDto']

export const PRIVACY_CUSTOMER_TYPES = ['PRIVATE', 'COMPANY'] as const satisfies readonly PrivacyCustomerType[]
export const PRIVACY_MANIFEST_KINDS = ['NOTICE', 'CONSENT', 'CONTROL', 'PREFILL'] as const satisfies readonly PrivacyManifestEntry['kind'][]
export const PRIVACY_PURPOSES = [
  'ORDER_COMMUNICATION',
  'INVOICE_DELIVERY',
  'PICKERL_REMINDER',
  'SERVICE_REMINDER',
  'REVIEW_REQUEST',
  'SEASONAL_OFFERS',
  'NEWSLETTER',
] as const satisfies readonly NonNullable<PrivacyManifestEntry['purpose']>[]
export const PRIVACY_CHANNELS = ['EMAIL', 'SMS', 'PHONE', 'POST'] as const satisfies readonly NonNullable<PrivacyManifestEntry['channel']>[]

const BASE = '/api/settings/privacy-declaration-templates'

export const privacyTemplateKeys = {
  all: ['privacy-declaration-templates'] as const,
  list: () => [...privacyTemplateKeys.all, 'list'] as const,
  mutate: () => [...privacyTemplateKeys.all, 'mutate'] as const,
}

export function usePrivacyTemplates() {
  return useQuery<{ data: PrivacyTemplate[] }>({
    queryKey: privacyTemplateKeys.list(),
    queryFn: () => fetchJsonWithAuth(BASE, 'Failed to load privacy declarations'),
  })
}

export type PrivacyUploadInput = {
  file: File
  legalEntityId: string
  customerType: PrivacyCustomerType
  noticeTextVersion: string
  consentTextVersion: string
}

export type PrivacyAction =
  | { kind: 'upload'; input: PrivacyUploadInput }
  | { kind: 'update'; id: string; payload: PrivacyUpdatePayload }
  | { kind: 'validate' | 'publish' | 'retire'; id: string }

function buildRequest(action: PrivacyAction): { path: string; init: RequestInit } {
  switch (action.kind) {
    case 'upload': {
      const { file, ...fields } = action.input
      const body = new FormData()
      Object.entries(fields).forEach(([name, value]) => body.append(name, value))
      body.append('file', file, file.name)
      return { path: `${BASE}/versions`, init: { method: 'POST', body } }
    }
    case 'update':
      return {
        path: `${BASE}/versions/${action.id}`,
        init: { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action.payload) },
      }
    default:
      return { path: `${BASE}/versions/${action.id}/${action.kind}`, init: { method: 'POST' } }
  }
}

/** One write against the privacy declaration API; the list refetches afterwards (the server decides, e.g. the publish check). */
export function usePrivacyMutation(fallback: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: privacyTemplateKeys.mutate(),
    mutationFn: (action: PrivacyAction) => {
      const { path, init } = buildRequest(action)
      return fetchJsonWithAuth<PrivacyVersion>(path, fallback, init)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: privacyTemplateKeys.all })
    },
  })
}
