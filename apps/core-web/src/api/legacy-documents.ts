import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { fetchWithAuth } from './client'
import { fetchJsonWithAuth } from './api-error'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { components } from './generated/openapi'

export type LegacyDocumentSummary = components['schemas']['LegacyDocumentSummaryDto']
export type LegacyDocumentDetail = components['schemas']['LegacyDocumentDetailDto']
export type LegacyDocumentJob = components['schemas']['LegacyDocumentJobDto']
type LegacyDocumentList = components['schemas']['LegacyDocumentListResponseDto']

export type LegacyDocumentScope = { vehicleId?: string; customerId?: string }

export const legacyDocumentKeys = {
  all: ['legacy-documents'] as const,
  list: (scope: LegacyDocumentScope) => ['legacy-documents', 'list', scope] as const,
  detail: (id: string) => ['legacy-documents', 'detail', id] as const,
}

export function legacyDocumentListUrl(scope: LegacyDocumentScope, cursor?: string | null): string {
  const params = new URLSearchParams({ limit: '50' })
  if (cursor) params.set('cursor', cursor)
  if (scope.vehicleId) params.set('vehicle_id', scope.vehicleId)
  if (scope.customerId) params.set('customer_id', scope.customerId)
  return `/api/legacy-documents?${params.toString()}`
}

export function useLegacyDocuments(scope: LegacyDocumentScope) {
  return useInfiniteQuery({
    queryKey: legacyDocumentKeys.list(scope),
    queryFn: ({ pageParam }) =>
      fetchJsonWithAuth<LegacyDocumentList>(legacyDocumentListUrl(scope, pageParam), 'Failed to load legacy documents'),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: Boolean(scope.vehicleId || scope.customerId),
  })
}

export function useLegacyDocument(id: string | null) {
  return useQuery({
    queryKey: legacyDocumentKeys.detail(id ?? ''),
    queryFn: () =>
      fetchJsonWithAuth<LegacyDocumentDetail>(
        `/api/legacy-documents/${encodeURIComponent(id ?? '')}`,
        'Failed to load legacy document',
      ),
    enabled: Boolean(id),
  })
}

export async function fetchLegacyDocumentPdf(id: string): Promise<Blob> {
  const response = await fetchWithAuth(`/api/legacy-documents/${encodeURIComponent(id)}/pdf`, { timeoutMs: EXPORT_REQUEST_TIMEOUT_MS })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('common:legacyHistory.pdfError'))
  }
  return response.blob()
}
