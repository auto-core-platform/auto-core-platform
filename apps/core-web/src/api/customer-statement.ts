import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type CustomerStatementEntry = components['schemas']['CustomerStatementEntryDto']

const statementsUrl = (customerId: string) => `/api/finance/receivables/customers/${customerId}`

async function get(url: string, accept: string): Promise<Response> {
  const response = await fetchWithAuth(url, { headers: { Accept: accept }, timeoutMs: EXPORT_REQUEST_TIMEOUT_MS })
  if (!response.ok) {
    await throwHttpError(response, i18n.t('finance:receivables.statement.failed'))
  }
  return response
}

/** One entry per legal entity that has something to state. */
export async function fetchCustomerStatements(customerId: string): Promise<CustomerStatementEntry[]> {
  const response = await get(`${statementsUrl(customerId)}/statements`, 'application/json')
  const body = (await response.json()) as components['schemas']['CustomerStatementListDto']
  return body.statements
}

export async function fetchCustomerStatementPdf(customerId: string, legalEntityId: string): Promise<Blob> {
  const query = new URLSearchParams({ legalEntityId })
  const response = await get(`${statementsUrl(customerId)}/statement.pdf?${query}`, 'application/pdf')
  return response.blob()
}
