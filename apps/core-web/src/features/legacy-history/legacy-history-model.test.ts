import { describe, expect, it } from 'vitest'
import { buildLegacyCorrectionPath, formatLegacyQuantity, signedGross } from './legacy-history-model'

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

  it('shows negative totals with the right sign (AUT-4310)', () => {
    expect(signedGross({ doc_type: 'INVOICE', gross_total: '-120.00' })).toBe(-120)
    expect(signedGross({ doc_type: 'CREDIT_MEMO', gross_total: '-12.00' })).toBe(12)
    expect(Object.is(signedGross({ doc_type: 'CREDIT_MEMO', gross_total: '0.00' }), 0)).toBe(true)
  })

  it('formats quantities for the locale instead of printing the raw API string', () => {
    expect(formatLegacyQuantity('1.000', 'h')).toBe('1 h')
    expect(formatLegacyQuantity('2.500', 'h')).toBe('2,5 h')
  })
})
