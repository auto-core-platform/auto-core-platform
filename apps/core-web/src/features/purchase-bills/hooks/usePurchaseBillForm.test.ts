import { act, renderHook } from '@testing-library/react'
import { setLegalEntityChoice } from '../legal-entity-choice'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addOrMergeStagedItem,
  addReceiptLines,
  buildPurchaseInvoiceMutationPayload,
  executeCreatePurchaseBillDraft,
  executePostPurchaseBill,
  useBillPaymentTerms,
  validatePurchaseBillForm,
  getRequiredFieldErrors,
} from './usePurchaseBillForm'
import type { BillLine } from '../types'
import { hasMissingUnitCost, isUnitCostRequired, unitCostInputValue, unitCostUpdates } from '../bill-utils'

const uploadMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/purchase-invoice-document', () => ({ uploadNewPurchaseInvoiceDocument: uploadMock }))

const staged = (unitCost: number) => ({ id: 'cat-oil', sku: 'OF-1007-MAH', name: 'Oil Filter', unitCost })

const AT_DEFAULTS = { taxRate: 20, taxCode: 'DOMESTIC' } as const

describe('addOrMergeStagedItem (AUT-1523)', () => {
  it('starts a new manual line at the staged purchase cost', () => {
    const [line] = addOrMergeStagedItem([], staged(17), 1, AT_DEFAULTS)
    expect(line).toMatchObject({ source: 'manual', catalogItemId: 'cat-oil', quantity: 1, unitCost: 17 })
  })

  it('leaves the cost at 0 (empty) when the purchase cost is unknown', () => {
    const [line] = addOrMergeStagedItem([], staged(0), 1, AT_DEFAULTS)
    expect(line.unitCost).toBe(0)
  })

  it('keeps an already entered cost when the same item is added again', () => {
    const [first] = addOrMergeStagedItem([], staged(17), 1, AT_DEFAULTS)
    const typed: BillLine[] = [{ ...first, unitCost: 15.5 }]
    const [merged] = addOrMergeStagedItem(typed, staged(17), 2, AT_DEFAULTS)
    expect(merged).toMatchObject({ quantity: 3, unitCost: 15.5 })
  })

  it('fills in a still-missing cost when the same item is added again', () => {
    const [first] = addOrMergeStagedItem([], staged(0), 1, AT_DEFAULTS)
    const [merged] = addOrMergeStagedItem([first], staged(17), 1, AT_DEFAULTS)
    expect(merged.unitCost).toBe(17)
  })

  it('shows the filled-in cost after the price field was cleared (AUT-3252)', () => {
    const [first] = addOrMergeStagedItem([], staged(17), 1, AT_DEFAULTS)
    const cleared: BillLine[] = [{ ...first, ...unitCostUpdates('') }]
    const [merged] = addOrMergeStagedItem(cleared, staged(17), 1, AT_DEFAULTS)
    expect(merged.unitCost).toBe(17)
    expect(unitCostInputValue(merged)).toBe('17')
  })

  it('keeps unreadable cost text so it still has to be corrected (AUT-3252)', () => {
    const [first] = addOrMergeStagedItem([], staged(17), 1, AT_DEFAULTS)
    const unreadable: BillLine[] = [{ ...first, ...unitCostUpdates('12,3x') }]
    const [merged] = addOrMergeStagedItem(unreadable, staged(17), 1, AT_DEFAULTS)
    expect(merged).toMatchObject({ quantity: 2, unitCost: 0, unitCostText: '12,3x' })
  })
})

describe('validatePurchaseBillForm unit cost', () => {
  it('blocks saving while a manual line has no purchase cost', () => {
    expect(validatePurchaseBillForm('v', 'INV-1', 1, true)).toEqual({
      valid: false,
      errorKey: 'purchaseBills.form.unitCostRequired',
    })
    expect(validatePurchaseBillForm('v', 'INV-1', 1, false)).toEqual({ valid: true })
  })

  it('blocks saving while an amount is unreadable, before asking for a price (AUT-3252)', () => {
    expect(validatePurchaseBillForm('v', 'INV-1', 1, true, undefined, true)).toEqual({
      valid: false,
      errorKey: 'purchaseBills.form.amountUnreadableBlocked',
    })
  })
})

describe('useBillPaymentTerms (AUT-1537)', () => {
  const terms = { payment_term_days: 14, skonto_days: 7, skonto_percent: '2' }

  it('follows invoice date and vendor terms until a due date is typed', () => {
    const { result, rerender } = renderHook(
      ({ invoiceDate }) => useBillPaymentTerms({ vendorId: 'v', savedDueDate: undefined, invoiceDate, vendor: terms, grossTotal: 100 }),
      { initialProps: { invoiceDate: '2026-12-08' } },
    )
    expect(result.current.dueDate).toBe('2026-12-22')
    expect(result.current.skonto?.deadline).toBe('2026-12-15')

    rerender({ invoiceDate: '2026-12-01' })
    expect(result.current.dueDate).toBe('2026-12-15')

    act(() => result.current.setDueDate('2026-12-30'))
    rerender({ invoiceDate: '2026-11-20' })
    expect(result.current.dueDate).toBe('2026-12-30')
  })

  it('uses 30 days and no Skonto without vendor terms', () => {
    const { result } = renderHook(() =>
      useBillPaymentTerms({ vendorId: 'v', savedDueDate: undefined, invoiceDate: '2026-12-08', vendor: undefined, grossTotal: 100 }),
    )
    expect(result.current.dueDate).toBe('2027-01-07')
    expect(result.current.skonto).toBeNull()
  })

  it('keeps the saved due date of an existing bill', () => {
    const { result } = renderHook(() =>
      useBillPaymentTerms({ vendorId: 'v', savedDueDate: '2026-12-31', invoiceDate: '2026-12-08', vendor: terms, grossTotal: 100 }),
    )
    expect(result.current.dueDate).toBe('2026-12-31')
  })
})

describe('buildPurchaseInvoiceMutationPayload Skonto (AUT-3255)', () => {
  const terms = { skonto_days: 14, skonto_percent: '2' }
  const saved = { vendorId: 'v', invoiceDate: '2026-12-08', deadline: '2027-01-03', percent: '3.00' }
  const build = (invoiceDate: string) =>
    buildPurchaseInvoiceMutationPayload('v', 'ER', invoiceDate, '2027-01-07', [], '', terms, saved)

  it('saves the stored Skonto of an unchanged bill', () => {
    expect(build('2026-12-08')).toMatchObject({ skontoPercent: 3, skontoDeadline: '2027-01-03' })
  })

  it('saves the vendor terms after a changed invoice date', () => {
    expect(build('2026-12-09')).toMatchObject({ skontoPercent: 2, skontoDeadline: '2026-12-23' })
  })
})

describe('validatePurchaseBillForm due date (AUT-1542)', () => {
  it('rejects a due date before the bill date', () => {
    expect(
      validatePurchaseBillForm('v', 'INV-1', 1, false, { invoiceDate: '2026-12-06', dueDate: '2025-01-01' }),
    ).toEqual({ valid: false, errorKey: 'purchaseBills.form.dueBeforeInvoiceDate' })
  })

  it('accepts a due date on or after the bill date', () => {
    const same = { invoiceDate: '2026-12-06', dueDate: '2026-12-06' }
    expect(validatePurchaseBillForm('v', 'INV-1', 1, false, same)).toEqual({ valid: true })
  })

  it('rejects a number of only spaces', () => {
    expect(validatePurchaseBillForm('v', '   ', 1).errorKey).toBe(
      'purchaseBills.form.vendorInvoiceNumberRequired',
    )
  })
})

describe('addReceiptLines order price (AUT-1535)', () => {
  it('keeps the order unit cost next to the editable invoice cost', () => {
    const [line] = addReceiptLines([], 'po-1', [
      {
        purchaseOrderId: 'po-1',
        purchaseOrderNumber: 'PO-2026-0002',
        catalogItemId: 'cat-1',
        purchaseOrderItemId: 'poi-1',
        catalogItemName: 'Oil Filter',
        quantityPending: 4,
        lastUnitCost: 17,
        unit: 'pcs',
      },
    ], AT_DEFAULTS)
    expect(line).toMatchObject({ unitCost: 17, orderUnitCost: 17 })
  })

  it('leaves the order price undefined for an unpriced order line and requires a typed price (AUT-2327)', () => {
    const [line] = addReceiptLines([], 'po-1', [
      {
        purchaseOrderId: 'po-1',
        purchaseOrderNumber: 'PO-2026-0002',
        catalogItemId: 'cat-1',
        purchaseOrderItemId: 'poi-1',
        catalogItemName: 'Oil',
        quantityPending: 4,
        lastUnitCost: null,
        unit: 'l',
      },
    ], AT_DEFAULTS)
    expect(line.orderUnitCost).toBeUndefined()
    expect(isUnitCostRequired(line)).toBe(true)
    expect(hasMissingUnitCost([line])).toBe(true)
    expect(hasMissingUnitCost([{ ...line, unitCost: 12 }])).toBe(false)
  })
})

describe('addReceiptLines estimated cost (AUT-4595)', () => {
  it('leaves the price empty so the bill sets it, without a price check against the estimate', () => {
    const [line] = addReceiptLines([], 'po-1', [
      {
        purchaseOrderId: 'po-1',
        purchaseOrderNumber: 'PO-2026-0002',
        catalogItemId: 'cat-1',
        purchaseOrderItemId: 'poi-1',
        catalogItemName: 'Hose',
        quantityPending: 1,
        lastUnitCost: 8,
        priceEstimated: true,
        unit: 'pcs',
      },
    ], AT_DEFAULTS)
    expect(line.orderUnitCost).toBeUndefined()
    expect(isUnitCostRequired(line)).toBe(true)
    expect(hasMissingUnitCost([line])).toBe(true)
  })
})

describe('getRequiredFieldErrors (AUT-1546)', () => {
  it('returns all missing required fields at once', () => {
    expect(getRequiredFieldErrors('', '  ', 0)).toEqual({
      vendor: 'purchaseBills.form.vendorRequired',
      number: 'purchaseBills.form.vendorInvoiceNumberRequired',
      lines: 'purchaseBills.form.atLeastOneLine',
    })
  })

  it('returns nothing when everything is filled', () => {
    expect(getRequiredFieldErrors('v', 'INV-1', 1)).toEqual({})
  })
})

describe('executeCreatePurchaseBillDraft document upload (AUT-2431)', () => {
  const line = {
    tempId: 'l1', source: 'manual', description: 'Fracht', quantity: 1, unitCost: 10, taxRate: 20, taxCode: 'DOMESTIC',
  } as BillLine
  const base = () => ({
    vendorId: 'v1',
    vendorInvoiceNumber: 'RE-1',
    invoiceDate: '2026-01-01',
    dueDate: '2026-02-01',
    documentTotal: '',
    lines: [line],
    createMutation: { mutateAsync: vi.fn().mockResolvedValue({ id: 'bill-1' }) },
    onSuccess: vi.fn(),
    setIsCreating: vi.fn(),
  })

  beforeEach(() => {
    uploadMock.mockReset()
  })

  it('uploads the staged file to the created draft before navigating', async () => {
    uploadMock.mockResolvedValue(undefined)
    const file = new File(['x'], 'beleg.pdf', { type: 'application/pdf' })
    const params = base()
    await executeCreatePurchaseBillDraft({ ...params, documentFiles: [file] })
    expect(uploadMock).toHaveBeenCalledWith('bill-1', [file])
    expect(params.onSuccess).toHaveBeenCalledWith({ id: 'bill-1' })
  })

  it('AUT-2882: sends the chosen legal entity and omits it when none was chosen', async () => {
    setLegalEntityChoice('le-2')
    const chosen = base()
    await executeCreatePurchaseBillDraft(chosen)
    expect(chosen.createMutation.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ legalEntityId: 'le-2' }))

    setLegalEntityChoice('')
    const defaulted = base()
    await executeCreatePurchaseBillDraft(defaulted)
    expect(defaulted.createMutation.mutateAsync.mock.calls[0][0]).not.toHaveProperty('legalEntityId')
  })

  it('still opens the draft when the upload fails', async () => {
    uploadMock.mockRejectedValue(new Error('boom'))
    const params = base()
    await executeCreatePurchaseBillDraft({ ...params, documentFiles: [new File(['x'], 'beleg.pdf')] })
    expect(params.onSuccess).toHaveBeenCalledWith({ id: 'bill-1' })
  })

  it('AUT-3268: a failed upload takes the other exit, so the post dialog does not open', async () => {
    uploadMock.mockRejectedValue(new Error('boom'))
    const params = base()
    const onDocumentFailed = vi.fn()
    await executeCreatePurchaseBillDraft({ ...params, onDocumentFailed, documentFiles: [new File(['x'], 'beleg.pdf')] })
    expect(onDocumentFailed).toHaveBeenCalledWith({ id: 'bill-1' })
    expect(params.onSuccess).not.toHaveBeenCalled()
  })

  it('does not upload without a staged file', async () => {
    const params = base()
    await executeCreatePurchaseBillDraft(params)
    expect(uploadMock).not.toHaveBeenCalled()
    expect(params.onSuccess).toHaveBeenCalledOnce()
  })
})

describe('executePostPurchaseBill and a failed autosave (AUT-3322)', () => {
  const params = (update: () => Promise<unknown>) => ({
    initialId: 'bill-1',
    vendorId: 'v1',
    vendorInvoiceNumber: 'RE-1',
    invoiceDate: '2026-01-01',
    dueDate: '2026-02-01',
    documentTotal: '',
    acknowledgeTotalDifference: false,
    lines: [
      { tempId: 'l1', source: 'manual', description: 'Fracht', quantity: 1, unitCost: 10, taxRate: 20, taxCode: 'DOMESTIC' } as BillLine,
    ],
    updateMutation: { mutateAsync: vi.fn(update) },
    postMutation: { mutateAsync: vi.fn().mockResolvedValue({ id: 'bill-1' }) },
    flush: vi.fn().mockResolvedValue(false),
    clearPendingSave: vi.fn(),
    onSuccess: vi.fn(),
    setIsPosting: vi.fn(),
  })

  it('drops it once the bill is saved for posting, so leaving reports nothing', async () => {
    const posted = params(() => Promise.resolve())
    await executePostPurchaseBill(posted)
    expect(posted.clearPendingSave).toHaveBeenCalledOnce()
    expect(posted.onSuccess).toHaveBeenCalledOnce()
  })

  it('asks the server to round when the dialog says so (AUT-3265)', async () => {
    const posted = { ...params(() => Promise.resolve()), roundToDocumentTotal: true }
    await executePostPurchaseBill(posted)
    expect(posted.postMutation.mutateAsync).toHaveBeenCalledWith({
      id: 'bill-1',
      acknowledgeTotalDifference: false,
      roundToDocumentTotal: true,
    })
  })

  it('keeps it when that save fails too', async () => {
    const failed = params(() => Promise.reject(new Error('offline')))
    await executePostPurchaseBill(failed)
    expect(failed.clearPendingSave).not.toHaveBeenCalled()
  })
})

describe('buildPurchaseInvoiceMutationPayload posting date (AUT-4613)', () => {
  const build = (postingDate?: string | null) =>
    buildPurchaseInvoiceMutationPayload('v-1', 'RE-1', '2026-01-28', '2026-02-11', [], '', null, undefined, postingDate)

  it('sends the chosen day', () => {
    expect(build('2026-02-10').postingDate).toBe('2026-02-10')
  })

  it('leaves the day to the server when none was chosen', () => {
    expect(build().postingDate).toBeNull()
  })
})
