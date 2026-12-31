import { describe, expect, it } from 'vitest'
import type { SupplierEInvoiceUploadResult } from '@/api/supplier-e-invoices'
import { reviewStep, uploadOutcome } from './review-step'
import { receipt } from './receipt.fixture'

const error = (code: string) => [{ code, severity: 'error' }] as ReturnType<typeof receipt>['findings']

describe('next step of a received e-invoice (AUT-4302)', () => {
  it.each([
    ['a file with a bill', { purchaseInvoiceId: 'bill-1' }, 'linked'],
    ['a credit note', { findings: error('CREDIT_NOTE') }, 'explain'],
    ['foreign currency', { findings: error('FOREIGN_CURRENCY') }, 'explain'],
    ['a readable file', {}, 'draft'],
    ['another recipient, which a person may confirm', { findings: error('RECIPIENT_MISMATCH') }, 'draft'],
    ['a broken rule', { findings: error('RULE_FAILED') }, 'recheck'],
    ['a file without lines', { hasContent: false }, 'recheck'],
    ['a check that is still open', { status: 'VALIDATION_PENDING' as const }, 'recheck'],
  ])('%s', (_case, change, step) => {
    expect(reviewStep(receipt(change))).toBe(step)
  })

  it.each([
    [true, 'attach'],
    [false, 'existing'],
  ])('a bill with the same number (attachable: %s)', (attachable, step) => {
    const existingBill = { id: 'bill-2', attachable } as ReturnType<typeof receipt>['existingBill']
    expect(reviewStep(receipt({ existingBill }))).toBe(step)
  })

  it('a file without lines is read again before its bill can take it', () => {
    const existingBill = { id: 'bill-2', attachable: false } as ReturnType<typeof receipt>['existingBill']
    expect(reviewStep(receipt({ hasContent: false, existingBill }))).toBe('recheck')
  })
})

describe('result of one uploaded file', () => {
  it.each<[string, Partial<SupplierEInvoiceUploadResult>, string]>([
    ['with a draft', { receipt: receipt({ purchaseInvoiceId: 'bill-1' }) }, 'draft'],
    ['without a draft', { receipt: receipt({}) }, 'review'],
    ['received before', { outcome: 'DUPLICATE', receipt: receipt({ purchaseInvoiceId: 'bill-1' }) }, 'existing'],
    ['without an e-invoice', { receipt: receipt({ status: 'NO_E_INVOICE' }) }, 'none'],
    ['refused', { outcome: 'REJECTED', errorCode: 'X' }, 'failed'],
  ])('%s', (_case, change, kind) => {
    expect(uploadOutcome({ filename: 'a.xml', outcome: 'RECEIVED', ...change }).kind).toBe(kind)
  })
})
