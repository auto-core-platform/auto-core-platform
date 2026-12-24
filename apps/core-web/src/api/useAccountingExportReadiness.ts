import { useQuery } from '@tanstack/react-query'
import type { components, paths } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { accountingExportKeys } from './useAccountingExports'

const ACCOUNTING_EXPORT_READINESS_API = '/api/finance/accounting-export-readiness'

type AccountingExportReadinessQuery = NonNullable<
  paths['/api/finance/accounting-export-readiness']['get']['parameters']['query']
>

export type AccountingExportReadinessStatus = NonNullable<
  AccountingExportReadinessQuery['status']
>
export type AccountingExportReadinessSortField = NonNullable<
  AccountingExportReadinessQuery['sortField']
>
export type AccountingExportReadinessSortDirection = NonNullable<
  AccountingExportReadinessQuery['sortDirection']
>
export type AccountingExportStatusFilter = NonNullable<AccountingExportReadinessQuery['exportStatus']>
export type AccountingExportReadinessResponse =
  components['schemas']['AccountingExportReadinessResponseDto']
export type AccountingExportReadinessDocument =
  components['schemas']['AccountingExportReadinessDocumentDto']
export type AccountingExportBlockerCode =
  components['schemas']['AccountingExportReadinessReasonDto']['code']
export type AccountingExportDocumentKind =
  components['schemas']['AccountingExportReadinessDocumentKindDto']['kind']

export interface AccountingExportReadinessParams {
  legalEntityId: string
  dateFrom: string
  dateTo: string
  status?: AccountingExportReadinessStatus
  reason?: AccountingExportBlockerCode
  documentKind?: AccountingExportDocumentKind
  search?: string
  exportStatus?: AccountingExportStatusFilter
  sortField?: AccountingExportReadinessSortField
  sortDirection?: AccountingExportReadinessSortDirection
  page?: number
  limit?: number
}

export const accountingExportReadinessKeys = {
  readiness: (params: AccountingExportReadinessParams) =>
    [...accountingExportKeys.all, 'readiness', params] as const,
}

export function buildAccountingExportReadinessQuery(
  params: AccountingExportReadinessParams,
): string {
  const searchParams = new URLSearchParams({
    legalEntityId: params.legalEntityId,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  })
  if (params.status) searchParams.set('status', params.status)
  if (params.reason) searchParams.set('reason', params.reason)
  if (params.documentKind) searchParams.set('documentKind', params.documentKind)
  if (params.search) searchParams.set('search', params.search)
  if (params.exportStatus) searchParams.set('exportStatus', params.exportStatus)
  if (params.sortField) searchParams.set('sortField', params.sortField)
  if (params.sortDirection) searchParams.set('sortDirection', params.sortDirection)
  if (params.page) searchParams.set('page', String(params.page))
  if (params.limit) searchParams.set('limit', String(params.limit))
  return searchParams.toString()
}

async function throwReadinessError(response: Response): Promise<never> {
  return throwHttpError(response, i18n.t('common:apiErrors.accounting.readinessLoadFailed'))
}

const EXPORT_PAGE_SIZE = 100

async function fetchReadinessPage(params: AccountingExportReadinessParams): Promise<AccountingExportReadinessResponse> {
  const response = await fetchWithAuth(`${ACCOUNTING_EXPORT_READINESS_API}?${buildAccountingExportReadinessQuery(params)}`)
  if (!response.ok) await throwReadinessError(response)
  return response.json() as Promise<AccountingExportReadinessResponse>
}

/** Every document matching the filters, page by page with the largest page size, cut at `cap` rows (AUT-1303). */
export async function fetchAllAccountingExportReadinessRows(
  params: AccountingExportReadinessParams,
  cap: number,
): Promise<{ rows: AccountingExportReadinessDocument[]; capped: boolean }> {
  const rows: AccountingExportReadinessDocument[] = []
  let page = 1
  let meta: { pageCount: number; total: number }
  do {
    const result = await fetchReadinessPage({ ...params, page, limit: EXPORT_PAGE_SIZE })
    rows.push(...result.data)
    meta = result.meta
    page += 1
  } while (page <= meta.pageCount && rows.length < cap)
  return { rows: rows.slice(0, cap), capped: meta.total > cap }
}

export function useAccountingExportReadiness(
  params: AccountingExportReadinessParams | null,
) {
  const queryParams: AccountingExportReadinessParams = params ?? {
    legalEntityId: '',
    dateFrom: '',
    dateTo: '',
  }

  return useQuery<AccountingExportReadinessResponse>({
    queryKey: accountingExportReadinessKeys.readiness(queryParams),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${ACCOUNTING_EXPORT_READINESS_API}?${buildAccountingExportReadinessQuery(queryParams)}`,
      )
      if (!response.ok) {
        await throwReadinessError(response)
      }
      return response.json() as Promise<AccountingExportReadinessResponse>
    },
    enabled: Boolean(params?.legalEntityId && params.dateFrom && params.dateTo),
  })
}
