import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { accessForRole } from '@/access/test-access'
import { createVehicleSaleActions, type VehicleSaleActionRecord } from './vehicle-stock-actions'

const t = ((key: string) => key) as unknown as TFunction<'vehicleStock'>

const record: VehicleSaleActionRecord = {
  id: 'sale-1',
  vehicleId: '',
  isDraft: false,
  isCancelled: false,
  isFinalizing: false,
  isDownloading: false,
  isSaving: false,
  canOpenStock: false,
  invoiceId: 'inv-1',
}

describe('vehicle sale back action without stock access (AUT-2355)', () => {
  const { back } = createVehicleSaleActions(t)

  it('is offered to ACCOUNTING and SALES', () => {
    expect(back.isAllowed(accessForRole('ACCOUNTING'))).toBe(true)
    expect(back.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(back.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('names the invoice, or just back, instead of the stock', () => {
    expect(back.labelFor?.(record)).toBe('sale.backToInvoiceAria')
    expect(back.labelFor?.({ ...record, invoiceId: undefined })).toBe('sale.backGenericAria')
    expect(back.labelFor?.({ ...record, canOpenStock: true, vehicleId: 'v1' })).toBe('sale.backToVehicleAria')
  })

  it('leads to the invoice of the sale', () => {
    const navigate = vi.fn()
    back.run(record, { navigate, onDownload: vi.fn(), onFinalize: vi.fn() })
    expect(navigate).toHaveBeenCalledWith('/sales/invoices/inv-1')
  })

  it('falls back to the start page without history', () => {
    const navigate = vi.fn()
    back.run({ ...record, invoiceId: undefined }, { navigate, onDownload: vi.fn(), onFinalize: vi.fn() })
    expect(navigate).toHaveBeenCalledWith('/')
  })

  it('still leads to the vehicle with stock access', () => {
    const navigate = vi.fn()
    back.run({ ...record, canOpenStock: true, vehicleId: 'v1' }, { navigate, onDownload: vi.fn(), onFinalize: vi.fn() })
    expect(navigate).toHaveBeenCalledWith('/vehicle-stock/v1')
  })
})
