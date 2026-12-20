import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export interface AccountingExportScope {
  legalEntityId: string
  dateFrom: string
  dateTo: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Reads legal entity and period from a URL; incomplete or malformed values yield empty strings. */
export function readAccountingExportScope(params: URLSearchParams): AccountingExportScope {
  const date = (key: string) => {
    const value = params.get(key) ?? ''
    return ISO_DATE.test(value) ? value : ''
  }
  return {
    legalEntityId: params.get('legalEntityId') ?? '',
    dateFrom: date('dateFrom'),
    dateTo: date('dateTo'),
  }
}

function scopeQuery(scope: AccountingExportScope): URLSearchParams {
  const query = new URLSearchParams()
  if (scope.legalEntityId) query.set('legalEntityId', scope.legalEntityId)
  if (scope.dateFrom) query.set('dateFrom', scope.dateFrom)
  if (scope.dateTo) query.set('dateTo', scope.dateTo)
  return query
}

/** Export panel in the finance settings, pre-filled and with the preview started. */
export function buildAccountingExportCreateLink(scope: AccountingExportScope): string {
  const query = scopeQuery(scope)
  query.set('subtab', 'accounting-export')
  query.set('preview', '1')
  return `${APP_ROUTE_PATHS.settings}/finance?${query.toString()}`
}

/** Readiness page for the same legal entity and period. */
export function buildAccountingExportReadinessLink(scope: AccountingExportScope, reason?: string): string {
  const params = scopeQuery(scope)
  if (reason) params.set('reason', reason)
  const query = params.toString()
  return query
    ? `${APP_ROUTE_PATHS.accountingExportReadiness}?${query}`
    : APP_ROUTE_PATHS.accountingExportReadiness
}
