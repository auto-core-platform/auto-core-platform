import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import * as purchaseOrderApi from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { PurchaseOrderDeliveryFields } from './PurchaseOrderDeliveryCard'

registerGermanUiForTests()

const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/api/purchase-orders')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const order = (overrides: Partial<PurchaseOrder>) =>
  ({ id: 'po-1', status: 'SENT', sent_at: '2026-12-01T09:00:00.000Z', expected_delivery_date: null, ...overrides }) as PurchaseOrder

describe('PurchaseOrderDeliveryFields', () => {
  const mutate = vi.fn()
  beforeEach(() => {
    accessRole.role = 'ADMIN'
    vi.mocked(purchaseOrderApi.useUpdatePODeliveryDate).mockReturnValue({ mutate, isPending: false } as never)
  })
  afterEach(() => {
    cleanup()
    mutate.mockReset()
  })

  it('WHEN the delivery day was yesterday THEN the overdue marker shows next to the date input', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: `${dayOffset(-1)}T00:00:00.000Z` })} />)
    expect(screen.getByText('Überfällig')).toBeTruthy()
    expect((screen.getByLabelText(deFinance.purchaseOrders.delivery.date) as HTMLInputElement).value).toBe(dayOffset(-1))
  })

  it('WHEN a date is picked and the field loses focus THEN it is sent as YYYY-MM-DD', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '2026-12-24' } })
    fireEvent.blur(input)
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: '2026-12-24' }, expect.any(Object))
  })

  it('WHEN a stored date is cleared and confirmed with Enter THEN null is sent', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: null }, expect.any(Object))
  })

  it('WHEN a date is typed segment by segment THEN nothing is saved until the entry is finished', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-01T00:00:00.000Z' })} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    for (const partial of ['2026-12-16', '0002-12-16', '0020-12-16', '0202-12-16']) {
      fireEvent.change(input, { target: { value: partial } })
    }
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '2027-12-16' } })
    fireEvent.blur(input)
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: '2027-12-16' }, expect.any(Object))
  })

  it('WHEN the year is implausible THEN it is not sent', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '0002-12-16' } })
    fireEvent.blur(input)
    expect(mutate).not.toHaveBeenCalled()
  })

  it.each([['SENT'], ['PARTIAL'], ['COMPLETED']] as const)('WHEN a %s order has no sent date (sent before it was recorded) THEN it does not read "not sent yet"', (status) => {
    render(<PurchaseOrderDeliveryFields po={order({ status, sent_at: null })} />)
    expect(screen.getByTestId('purchase-order-sent-at').textContent).toBe('–')
  })

  it('WHEN the order is a draft without dates THEN the sent date reads "not sent yet"', () => {
    render(<PurchaseOrderDeliveryFields po={order({ status: 'DRAFT', sent_at: null })} />)
    expect(screen.getByTestId('purchase-order-sent-at').textContent).toBe(deFinance.purchaseOrders.delivery.notSent)
  })

  it('WHEN the order is completed THEN the delivery day is read-only', () => {
    render(<PurchaseOrderDeliveryFields po={order({ status: 'COMPLETED', expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    expect(document.querySelector('input[type="date"]')).toBeNull()
    expect(screen.queryByText('Überfällig')).toBeNull()
  })

  it('WHEN the user is a mechanic THEN the delivery day is read-only', () => {
    accessRole.role = 'TECH'
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    expect(document.querySelector('input[type="date"]')).toBeNull()
  })
})
