import { describe, expect, it } from 'vitest'
import { buildLegacyCorrectionPath, signedGross } from './legacy-history-model'

describe('legacy history model', () => {
  it('links the correction to a new ACP document with the legacy number', () => {
    expect(buildLegacyCorrectionPath({ doc_no: 'OLD 001', customer_id: 'c1' })).toBe(
      '/sales-orders/new?legacyDocNo=OLD+001&customerId=c1',
    )
    expect(buildLegacyCorrectionPath({ doc_no: 'X', customer_id: null })).toBe('/sales-orders/new?legacyDocNo=X')
  })

  it('applies the credit memo sign once', () => {
    expect(signedGross({ doc_type: 'INVOICE', gross_total: '120.00' })).toBe(120)
    expect(signedGross({ doc_type: 'CREDIT_MEMO', gross_total: '12.00' })).toBe(-12)
  })
})
