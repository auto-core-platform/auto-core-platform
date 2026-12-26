import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import type { components } from '@/api/generated/openapi'
import { createHttpError, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'

export type PreviewAccountingExportDto =
  components['schemas']['PreviewAccountingExportDto']
export type AccountingExportPreviewResponseDto =
  components['schemas']['AccountingExportPreviewResponseDto']
export type GenerateAccountingExportDto =
  components['schemas']['GenerateAccountingExportDto']
export type AccountingExportCreatedResponseDto =
  components['schemas']['AccountingExportCreatedResponseDto']
export type AccountingExportSummaryDto =
  components['schemas']['AccountingExportSummaryDto']
export type AccountingExportDetailDto =
  components['schemas']['AccountingExportDetailDto']

const ACCOUNTING_EXPORTS_API = '/api/finance/accounting-exports'

export const accountingExportKeys = {
  all: ['accounting-exports'] as const,
  list: (params: AccountingExportsListParams = {}) =>
    [...accountingExportKeys.all, 'list', params] as const,
  detail: (id: string) => [...accountingExportKeys.all, 'detail', id] as const,
  missingAllocations: (invoiceId: string) => [...accountingExportKeys.all, 'missing-allocations', invoiceId] as const,
}

export interface AccountingExportsListParams {
  page?: number
  limit?: number
  search?: string
  legalEntityId?: string
}

export interface AccountingExportsListResponse {
  data: AccountingExportSummaryDto[]
  meta: {
    total: number
    page: number
    limit: number
    pageCount: number
  }
}

async function parseApiError(response: Response, fallback: string): Promise<never> {
  return throwHttpError(response, fallback)
}

export function usePreviewAccountingExport() {
  return useMutation({
    mutationFn: async (payload: PreviewAccountingExportDto) => {
      const response = await fetchWithAuth(`${ACCOUNTING_EXPORTS_API}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseApiError(response, 'Failed to preview accounting export')
      }
      return response.json() as Promise<AccountingExportPreviewResponseDto>
    },
  })
}

export function useGenerateAccountingExport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: GenerateAccountingExportDto) => {
      const response = await fetchWithAuth(ACCOUNTING_EXPORTS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseApiError(response, 'Failed to generate accounting export')
      }
      return response.json() as Promise<AccountingExportCreatedResponseDto>
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
    },
  })
}

export type WithdrawAccountingExportDto = components['schemas']['WithdrawAccountingExportDto']

/** AUT-4672: takes a run back; its file stays, its content is exported again. */
export function useWithdrawAccountingExport(exportId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['finance', 'accounting-export', 'withdraw'],
    mutationFn: async (payload: WithdrawAccountingExportDto) => {
      const response = await fetchWithAuth(`${ACCOUNTING_EXPORTS_API}/${exportId}/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        await parseApiError(response, 'Failed to take back accounting export')
      }
      return response.json() as Promise<AccountingExportDetailDto>
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
    },
  })
}

export function useAccountingExports(params: AccountingExportsListParams = {}) {
  return useQuery<AccountingExportsListResponse>({
    queryKey: accountingExportKeys.list(params),
    queryFn: async () => {
      const searchParams = new URLSearchParams()
      if (params.page) searchParams.set('page', String(params.page))
      if (params.limit) searchParams.set('limit', String(params.limit))
      if (params.search) searchParams.set('search', params.search)
      if (params.legalEntityId) {
        searchParams.set('legalEntityId', params.legalEntityId)
      }

      const query = searchParams.toString()
      const response = await fetchWithAuth(
        query ? `${ACCOUNTING_EXPORTS_API}?${query}` : ACCOUNTING_EXPORTS_API,
      )
      if (!response.ok) {
        await parseApiError(response, 'Failed to load accounting export history')
      }
      return response.json() as Promise<AccountingExportsListResponse>
    },
    refetchOnWindowFocus: true,
  })
}

export function useAccountingExportDetail(id: string | null) {
  return useQuery<AccountingExportDetailDto>({
    queryKey: accountingExportKeys.detail(id ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${ACCOUNTING_EXPORTS_API}/${id}`)
      if (!response.ok) {
        await parseApiError(response, 'Failed to load accounting export details')
      }
      return response.json() as Promise<AccountingExportDetailDto>
    },
    enabled: Boolean(id),
  })
}

export type AccountingExportDownloadResult = {
  blob: Blob
  sha256: string
  filename: string
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null
  const quoted = header.match(/filename="([^"]+)"/i)
  if (quoted?.[1]) return quoted[1]
  const unquoted = header.match(/filename=([^;\s]+)/i)
  return unquoted?.[1] ?? null
}

export async function downloadAccountingExportCsv(
  exportId: string,
  expectedSha256?: string,
): Promise<AccountingExportDownloadResult> {
  const response = await fetchWithAuth(
    `${ACCOUNTING_EXPORTS_API}/${exportId}/download`,
    {
      headers: { Accept: 'text/csv' },
      timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
    },
  )

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      await parseApiError(response, i18n.t('common:apiErrors.accounting.exportDownloadFailed'))
    }
    throw createHttpError(i18n.t('common:apiErrors.accounting.exportDownloadFailed'), response.status)
  }

  const headerSha256 =
    response.headers.get('X-Checksum-SHA256') ??
    response.headers.get('x-checksum-sha256')
  const filename =
    parseContentDispositionFilename(response.headers.get('content-disposition')) ??
    `accounting-export-${exportId}.csv`
  const blob = await response.blob()
  const computed = await computeBlobSha256Hex(blob)

  assertBlobMatchesSha256(computed, expectedSha256, headerSha256)

  const reference = (expectedSha256 ?? headerSha256 ?? computed).trim().toLowerCase()

  return { blob, sha256: reference, filename }
}

export function assertBlobMatchesSha256(
  computedHex: string,
  expectedSha256?: string | null,
  headerSha256?: string | null,
): void {
  const reference = (expectedSha256 ?? headerSha256 ?? '').trim().toLowerCase()
  const actual = computedHex.trim().toLowerCase()
  if (!reference || actual !== reference) {
    throw createHttpError(i18n.t('common:apiErrors.accounting.checksumMismatch'), 422)
  }
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(buffer))
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
