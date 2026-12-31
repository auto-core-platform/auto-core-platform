import { describe, expect, it } from 'vitest'
import { mappingInputIds } from '@/components/settings/accounting-mapping-anchor'
import { taxCaseAccountPath } from './tax-case-account'

const refusal = (data: Record<string, unknown>) => ({ status: 422, data })

describe('taxCaseAccountPath (AUT-4866)', () => {
  it('links to the account input of the tax case in the profile of the legal entity', () => {
    const path = taxCaseAccountPath(
      refusal({ code: 'ACCOUNTING_MAPPING_INCOMPLETE', params: { taxCase: 'IC_SUPPLY', legalEntityId: 'le-1' } }),
    )
    const row = mappingInputIds({ key: 'tax_case:IC_SUPPLY', taxMode: 'STANDARD', taxRate: '0.00' })
    expect(path).toBe(`/settings/finance?subtab=accounting-export&legalEntityId=le-1#${row.revenue}`)
  })

  it('gives no link when the refusal names no tax case', () => {
    expect(
      taxCaseAccountPath(refusal({ code: 'ACCOUNTING_MAPPING_INCOMPLETE', params: { lineNumber: '1', taxRate: '0.00' } })),
    ).toBeUndefined()
  })

  it('gives no link for other errors', () => {
    expect(taxCaseAccountPath(refusal({ code: 'HTTP_409' }))).toBeUndefined()
  })
})
