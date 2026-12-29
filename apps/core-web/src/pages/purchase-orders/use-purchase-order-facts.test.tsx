import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import * as purchaseOrderApi from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { DocumentFactsBar } from '@/components/document/DocumentFactsBar'
import { usePurchaseOrderFacts } from './use-purchase-order-facts'

registerGermanUiForTests()

const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/api/purchase-orders')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const order = (overrides: Partial<PurchaseOrder>) =>
  ({
    id: 'po-1',
    status: 'SENT',
    sent_at: '2026-12-01T09:00:00.000Z',
    createdAt: '2026-01-05T09:00:00.000Z',
    expected_delivery_date: null,
    ...overrides,
  }) as PurchaseOrder

const deDate = (day: string) => day.split('-').reverse().join('.')

/** The facts line of the page, without its frame. */
function PurchaseOrderDeliveryFields({ po }: { po: PurchaseOrder }) {
  return <DocumentFactsBar facts={usePurchaseOrderFacts(po).filter((fact) => fact !== null)} />
}

describe('usePurchaseOrderFacts: sent and delivery date', () => {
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
    expect((screen.getByLabelText(deFinance.purchaseOrders.delivery.date) as HTMLInputElement).value).toBe(dayOffset(-1).split('-').reverse().join('.'))
  })

  it('WHEN a complete date is typed THEN it is sent as YYYY-MM-DD', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '24.12.2026' } })
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: '2026-12-24' }, expect.any(Object))
  })

  it('WHEN a stored date is cleared and the field loses focus THEN null is sent', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '' } })
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: null }, expect.any(Object))
  })

  it.each([
    ['a short date', '01.12.27', [[{ id: 'po-1', expectedDeliveryDate: '2027-12-01' }, expect.any(Object)]]],
    ['an impossible date', '31.11.2026', []],
  ])('WHEN a stored date is cleared and %s is typed and left THEN no null is sent', (_name, typed, requests) => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.blur(input)
    expect(mutate.mock.calls).toEqual(requests)
  })

  it('WHEN a date is typed segment by segment THEN nothing is saved until the entry is finished', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-01T00:00:00.000Z' })} />)
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date)
    for (const partial of ['1', '16.12', '16.12.2', '16.12.202']) {
      fireEvent.change(input, { target: { value: partial } })
    }
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '16.12.2027' } })
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: '2027-12-16' }, expect.any(Object))
  })

  const typeAndLeave = (typed: string) => {
    const input = screen.getByLabelText(deFinance.purchaseOrders.delivery.date) as HTMLInputElement
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.blur(input)
    return input
  }

  it.each([
    ['24.12.26', '2026-12-24'],
    ['24.12.', `${new Date().getFullYear()}-12-24`],
  ])('WHEN the short date %s is typed and left THEN %s is sent (AUT-3305)', (typed, iso) => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    typeAndLeave(typed)
    expect(mutate).toHaveBeenLastCalledWith({ id: 'po-1', expectedDeliveryDate: iso }, expect.any(Object))
  })

  it('WHEN the text is no date THEN the field says so, keeps the text and sends nothing (AUT-3305)', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    const input = typeAndLeave('24.12.2')
    expect(input.value).toBe('24.12.2')
    expect(screen.getByRole('alert').textContent).toContain('gültiges Datum')
    expect(mutate).not.toHaveBeenCalled()
  })

  it.each([
    ['24.12.62', '24.12.1962'],
    ['16.12.1950', '16.12.1950'],
  ])('WHEN %s, a day before 2000, is typed and left THEN the field names the reason and keeps %s (AUT-3305)', (typed, shown) => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: `${dayOffset(3)}T00:00:00.000Z` })} />)
    const input = typeAndLeave(typed)
    expect(input.value).toBe(shown)
    expect(screen.getByRole('alert').textContent).toBe('Vor dem Bestelldatum (05.01.2026)')
    expect(screen.queryByRole('button', { name: deFinance.purchaseOrders.delivery.confirm })).toBeNull()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('WHEN a word is typed over the stored date THEN the field says so, keeps the word and sends nothing (AUT-3305)', () => {
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: `${dayOffset(3)}T00:00:00.000Z` })} />)
    const input = typeAndLeave('morgen')
    expect(input.value).toBe('morgen')
    expect(screen.getByRole('alert').textContent).toContain('gültiges Datum')
    expect(mutate).not.toHaveBeenCalled()
  })

  it('WHEN the day is before the order date THEN it asks with the reason and sends it only after confirming (AUT-3305)', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    typeAndLeave('01.01.2020')
    expect(screen.getByRole('alert').textContent).toBe('Vor dem Bestelldatum (05.01.2026)')
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: deFinance.purchaseOrders.delivery.confirm }))
    expect(mutate.mock.calls).toEqual([[{ id: 'po-1', expectedDeliveryDate: '2020-01-01', confirmDeliveryDate: true }, expect.any(Object)]])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('WHEN the day is more than a year ahead and discarded THEN the stored day returns and nothing is sent (AUT-3305)', () => {
    const stored = dayOffset(3)
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: `${stored}T00:00:00.000Z` })} />)
    const input = typeAndLeave('31.12.2099')
    expect(screen.getByRole('alert').textContent).toBe(deFinance.purchaseOrders.delivery.farAhead)
    fireEvent.click(screen.getByRole('button', { name: deFinance.purchaseOrders.delivery.discard }))
    expect(input.value).toBe(deDate(stored))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('WHEN the asked day is edited into unreadable text THEN the question disappears (AUT-3305)', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    typeAndLeave('01.01.2020')
    typeAndLeave('01.01.202')
    expect(screen.queryByRole('button', { name: deFinance.purchaseOrders.delivery.confirm })).toBeNull()
  })

  it.each([['DRAFT'], ['SENT'], ['PARTIAL'], ['COMPLETED']] as const)('WHEN a %s order has no sent date THEN the fact is left out', (status) => {
    render(<PurchaseOrderDeliveryFields po={order({ status, sent_at: null })} />)
    expect(screen.queryByText(deFinance.purchaseOrders.delivery.sentAt)).toBeNull()
  })

  it('WHEN the order was sent THEN the day shows', () => {
    render(<PurchaseOrderDeliveryFields po={order({})} />)
    expect(screen.getByTestId('purchase-order-sent-at')).toHaveTextContent('01.12.2026')
  })

  it.each([['COMPLETED'], ['CANCELLED']] as const)('WHEN a %s order has no delivery day THEN the fact is left out', (status) => {
    render(<PurchaseOrderDeliveryFields po={order({ status })} />)
    expect(screen.queryByText(deFinance.purchaseOrders.delivery.date)).toBeNull()
  })

  it('WHEN the order is completed THEN the delivery day is read-only', () => {
    render(<PurchaseOrderDeliveryFields po={order({ status: 'COMPLETED', expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('24.12.2026')).toBeTruthy()
    expect(screen.queryByText('Überfällig')).toBeNull()
  })

  it('WHEN the user is a mechanic THEN the delivery day is read-only', () => {
    accessRole.role = 'TECH'
    render(<PurchaseOrderDeliveryFields po={order({ expected_delivery_date: '2026-12-24T00:00:00.000Z' })} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('24.12.2026')).toBeTruthy()
  })
})
