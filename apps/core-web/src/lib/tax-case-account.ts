import { normalizeApiError } from '@/api/api-error'
import { mappingInputIds } from '@/components/settings/accounting-mapping-anchor'
import { getAccountingProfileEditPath } from '@/components/settings/legal-entity-sections'

/** Way to the profile row of the tax case an issuance was refused for (AUT-4866); undefined for other errors. */
export function taxCaseAccountPath(error: unknown): string | undefined {
  const apiError = normalizeApiError(error)
  if (apiError?.code !== 'ACCOUNTING_MAPPING_INCOMPLETE') return undefined
  const { taxCase, legalEntityId } = apiError.params
  if (!taxCase || !legalEntityId) return undefined
  const row = mappingInputIds({ key: `tax_case:${taxCase}`, taxMode: 'STANDARD', taxRate: '0.00' })
  return `${getAccountingProfileEditPath(legalEntityId)}#${row.revenue}`
}
