import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'

export type ScannerIntegration = components['schemas']['ScannerIntegrationResponseDto']
export type ScannerIntegrationWithSecrets = components['schemas']['ScannerIntegrationWithSecretsResponseDto']
export type ScannerSecrets = components['schemas']['ScannerIntegrationSecretsDto']
export type ScannerInstallation = components['schemas']['ScannerInstallationResponseDto']
export type ScannerOptions = components['schemas']['ScannerOptionsResponseDto']
export type ScannerRequestLogPage = components['schemas']['ScannerRequestLogPageResponseDto']
export type ScannerDuplicateWritePage = components['schemas']['ScannerDuplicateWritePageResponseDto']
export type ScannerModuleId = ScannerIntegration['enabledModules'][number]
export type UpdateScannerIntegrationPayload = components['schemas']['UpdateScannerIntegrationDto']
export type CreateScannerInstallationPayload = components['schemas']['CreateScannerInstallationDto']
export type CreateScannerMappingPayload = components['schemas']['CreateScannerStorageMappingDto']
export type CreateScannerUserLinkPayload = components['schemas']['CreateScannerUserLinkDto']

export const SCANNER_MODULES = [
  'ARTICLE_STORAGE_INFO',
  'ARTICLE_ACCEPTING',
  'ARTICLE_STORING',
  'INVENTORY',
  'DEPOT_ORDER',
  'CUSTOMER_ORDER',
] as const satisfies readonly ScannerModuleId[]

export const REQUEST_LOG_PAGE_SIZE = 10

export const scannerKeys = {
  all: ['scanner-integrations'] as const,
  list: () => [...scannerKeys.all, 'list'] as const,
  options: () => [...scannerKeys.all, 'options'] as const,
  duplicates: (page: number) => [...scannerKeys.all, 'duplicate-writes', page] as const,
  requests: (id: string, page: number) => [...scannerKeys.all, 'requests', id, page] as const,
}

async function scannerFetch<T>(path: string, init: RequestInit | undefined, fallback: string): Promise<T> {
  const response = await fetchWithAuth(path, init)
  if (!response.ok) {
    await throwHttpError(response, fallback)
  }
  return response.json() as Promise<T>
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export function useScannerIntegrations() {
  return useQuery<{ data: ScannerIntegration[] }>({
    queryKey: scannerKeys.list(),
    queryFn: () => scannerFetch('/api/scanner-integrations', undefined, 'Failed to load scanner integrations'),
  })
}

export function useScannerOptions(enabled: boolean) {
  return useQuery<ScannerOptions>({
    queryKey: scannerKeys.options(),
    enabled,
    queryFn: () => scannerFetch('/api/scanner-integrations/options', undefined, 'Failed to load scanner options'),
  })
}

export function useScannerRequests(id: string, page: number, enabled: boolean) {
  return useQuery<ScannerRequestLogPage>({
    queryKey: scannerKeys.requests(id, page),
    enabled,
    queryFn: () =>
      scannerFetch(`/api/scanner-integrations/${id}/requests?page=${page}&pageSize=${REQUEST_LOG_PAGE_SIZE}`, undefined, 'Failed to load scanner requests'),
  })
}

export function useScannerDuplicateWrites(page: number) {
  return useQuery<ScannerDuplicateWritePage>({
    queryKey: scannerKeys.duplicates(page),
    queryFn: () =>
      scannerFetch(`/api/scanner-integrations/duplicate-writes?page=${page}&pageSize=${REQUEST_LOG_PAGE_SIZE}`, undefined, 'Failed to load duplicate bookings'),
  })
}

/** One mutation against the scanner admin API; the list refetches afterwards. */
function useScannerMutation<TVariables, TResult>(
  action: string,
  build: (variables: TVariables) => { path: string; init: RequestInit },
  fallback: string,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...scannerKeys.all, 'mutate', action],
    mutationFn: (variables: TVariables) => {
      const { path, init } = build(variables)
      return scannerFetch<TResult>(path, init, fallback)
    },
    // Also after an error: a refused removal means the entry was used since the list was loaded.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: scannerKeys.all })
    },
  })
}

export const useCreateScannerIntegration = () =>
  useScannerMutation<{ name: string }, ScannerIntegrationWithSecrets>(
    'create',
    (body) => ({ path: '/api/scanner-integrations', init: jsonInit('POST', body) }),
    'Failed to create scanner integration',
  )

export const useUpdateScannerIntegration = () =>
  useScannerMutation<{ id: string; payload: UpdateScannerIntegrationPayload }, ScannerIntegration>(
    'update',
    ({ id, payload }) => ({ path: `/api/scanner-integrations/${id}`, init: jsonInit('PATCH', payload) }),
    'Failed to update scanner integration',
  )

export const useRotateScannerIntegration = () =>
  useScannerMutation<string, ScannerIntegrationWithSecrets>(
    'rotate',
    (id) => ({ path: `/api/scanner-integrations/${id}/rotate`, init: jsonInit('POST') }),
    'Failed to rotate scanner credentials',
  )

export const useRevokeScannerIntegration = () =>
  useScannerMutation<string, ScannerIntegration>(
    'revoke',
    (id) => ({ path: `/api/scanner-integrations/${id}/revoke`, init: jsonInit('POST') }),
    'Failed to revoke scanner integration',
  )

export const useAddScannerInstallation = () =>
  useScannerMutation<{ id: string; payload: CreateScannerInstallationPayload }, ScannerIntegration>(
    'add-installation',
    ({ id, payload }) => ({ path: `/api/scanner-integrations/${id}/installations`, init: jsonInit('POST', payload) }),
    'Failed to add scanner installation',
  )

export const useRemoveScannerInstallation = () =>
  useScannerMutation<{ id: string; installationRowId: string }, ScannerIntegration>(
    'remove-installation',
    ({ id, installationRowId }) => ({ path: `/api/scanner-integrations/${id}/installations/${installationRowId}`, init: jsonInit('DELETE') }),
    'Failed to remove scanner installation',
  )

export const useSetScannerEntryBlocked = () =>
  useScannerMutation<{ id: string; kind: 'installations' | 'user-links'; entryId: string; blocked: boolean }, ScannerIntegration>(
    'set-entry-blocked',
    ({ id, kind, entryId, blocked }) => ({ path: `/api/scanner-integrations/${id}/${kind}/${entryId}`, init: jsonInit('PATCH', { blocked }) }),
    'Failed to change scanner entry',
  )

export const useAddScannerMapping = () =>
  useScannerMutation<{ id: string; installationRowId: string; payload: CreateScannerMappingPayload }, ScannerIntegration>(
    'add-mapping',
    ({ id, installationRowId, payload }) => ({
      path: `/api/scanner-integrations/${id}/installations/${installationRowId}/mappings`,
      init: jsonInit('POST', payload),
    }),
    'Failed to add storage mapping',
  )

export const useRemoveScannerMapping = () =>
  useScannerMutation<{ id: string; mappingId: string }, ScannerIntegration>(
    'remove-mapping',
    ({ id, mappingId }) => ({ path: `/api/scanner-integrations/${id}/mappings/${mappingId}`, init: jsonInit('DELETE') }),
    'Failed to remove storage mapping',
  )

export const useAddScannerUserLink = () =>
  useScannerMutation<{ id: string; payload: CreateScannerUserLinkPayload }, ScannerIntegration>(
    'add-user-link',
    ({ id, payload }) => ({ path: `/api/scanner-integrations/${id}/user-links`, init: jsonInit('POST', payload) }),
    'Failed to add user link',
  )

export const useRemoveScannerUserLink = () =>
  useScannerMutation<{ id: string; linkId: string }, ScannerIntegration>(
    'remove-user-link',
    ({ id, linkId }) => ({ path: `/api/scanner-integrations/${id}/user-links/${linkId}`, init: jsonInit('DELETE') }),
    'Failed to remove user link',
  )
