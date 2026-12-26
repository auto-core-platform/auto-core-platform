import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import VehicleOrderPage from './VehicleOrderPage'

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as string,
  order: undefined as object | undefined,
  isError: false,
  create: vi.fn(),
  update: vi.fn(),
  markOrdered: vi.fn(),
  changeDate: vi.fn(),
  cancel: vi.fn(),
  refetch: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/features/actions/use-action-access', () => ({
  useActionAccess: () => accessForRole(mocks.role as FixtureRole),
}))
vi.mock('react-i18next', () => {
  const t = (key: string) => key
  const value = { t, i18n: { language: 'de' } }
  return { useTranslation: () => value }
})
vi.mock('@/lib/i18n', async (original) => ({
  ...(await original<typeof import('@/lib/i18n')>()),
  ensureNamespaceLoaded: vi.fn(),
}))
vi.mock('@/pages/vehicle-stock/PurchaseVendorPicker', () => ({
  PurchaseVendorPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('vendor-1')}>
      pick-vendor
    </button>
  ),
}))
vi.mock('@/api/vehicle-orders', () => ({
  useVehicleOrder: () => ({ data: mocks.order, isError: mocks.isError, refetch: mocks.refetch }),
  useCreateVehicleOrder: () => ({ mutateAsync: mocks.create }),
  useUpdateVehicleOrder: () => ({ mutateAsync: mocks.update }),
  useMarkVehicleOrderOrdered: () => ({ mutateAsync: mocks.markOrdered, isPending: false }),
  useChangeVehicleOrderDate: () => ({ mutateAsync: mocks.changeDate, isPending: false }),
  useCancelVehicleOrder: () => ({ mutateAsync: mocks.cancel, isPending: false }),
  useCopyVehicleOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReopenVehicleOrder: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/pages/vehicle-stock/useVehicleSaleSeller', () => ({ useSellerEmployees: () => [] }))

const order = (overrides: object = {}) => ({
  id: 'o-1',
  order_number: 'VO-2026-0001',
  status: 'DRAFT',
  make: 'VW',
  model: 'Golf',
  variant: null,
  color: null,
  interior: null,
  model_year: null,
  inventory_role: 'NEW',
  list_price_net: null,
  expected_purchase_price_net: null,
  expected_tax_basis: 'VAT_SHOWN',
  vendor_id: null,
  vendor_name: null,
  supplier_order_number: null,
  promised_date: '2026-03-02',
  expected_date: null,
  overdue: [],
  at_risk: false,
  cancel_reason: null,
  options: [],
  date_changes: [],
  customer_id: null,
  customer_name: null,
  signature_state: 'NONE',
  documents: [],
  customer_changes: [],
  ...overrides,
})

const open = (id: string) =>
  render(
    <MemoryRouter initialEntries={[`/vehicle-stock/orders/${id}`]}>
      <Link to="/dashboard">elsewhere</Link>
      <EntityActionConfirmHost />
      <Routes>
        <Route path="/dashboard" element={<p>dashboard-page</p>} />
        <Route path="/vehicle-stock/orders/new" element={<VehicleOrderPage />} />
        <Route path="/vehicle-stock/orders/:id" element={<VehicleOrderPage />} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  mocks.role = 'ADMIN'
  mocks.order = undefined
  mocks.isError = false
  for (const mock of [mocks.create, mocks.update, mocks.markOrdered, mocks.changeDate, mocks.cancel, mocks.refetch]) {
    mock.mockReset()
    mock.mockResolvedValue(order())
  }
})
afterEach(cleanup)

const field = (label: string) => screen.getByLabelText(label)

describe('VehicleOrderPage (AUT-4544)', () => {
  it('WHEN make and model are typed THEN the order is created once, without VIN and price', async () => {
    mocks.order = undefined
    open('new')
    fireEvent.change(field('orders.fields.make'), { target: { value: 'VW' } })
    expect(mocks.create).not.toHaveBeenCalled()
    fireEvent.change(field('orders.fields.model'), { target: { value: 'Golf' } })
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ make: 'VW', model: 'Golf', list_price_net: null, vendor_id: null, options: [] }),
    )
    expect(screen.queryByLabelText(/vin/i)).not.toBeInTheDocument()
  })

  it('WHEN a draft has no supplier THEN "ordered" is disabled and says why; with one it saves first', async () => {
    mocks.order = order()
    open('o-1')
    const ordered = await screen.findByRole('button', { name: 'orders.markOrdered' })
    expect(ordered).toBeDisabled()
    expect(screen.getByText('orders.vendorMissing')).toBeInTheDocument()

    fireEvent.click(screen.getByText('pick-vendor'))
    expect(screen.queryByText('orders.vendorMissing')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'orders.markOrdered' }))
    await waitFor(() => expect(mocks.markOrdered).toHaveBeenCalledWith('o-1'))
    expect(mocks.update).toHaveBeenCalledWith({ id: 'o-1', data: expect.objectContaining({ vendor_id: 'vendor-1' }) })
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.markOrdered.mock.invocationCallOrder[0])
  })

  it('WHEN a required field is emptied THEN it says so and "ordered" does not run on the old values', async () => {
    mocks.order = order({ vendor_id: 'vendor-1' })
    open('o-1')
    fireEvent.change(await screen.findByLabelText('orders.fields.model'), { target: { value: '' } })
    expect(screen.getByRole('status')).toHaveTextContent('orders.save.incomplete')
    fireEvent.click(screen.getByRole('button', { name: 'orders.markOrdered' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.markOrdered).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('WHEN a promised date is changed THEN a reason is needed before it saves', async () => {
    mocks.order = order()
    open('o-1')
    fireEvent.click(await screen.findByRole('button', { name: 'orders.dates.change: orders.dates.PROMISED' }))
    const dialog = screen.getByTestId('vehicle-order-date-dialog')
    const save = within(dialog).getByRole('button', { name: 'orders.dates.save' })
    expect(save).toBeDisabled()
    expect(within(dialog).getByText('orders.dates.reasonMissing')).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('orders.dates.reason'), { target: { value: 'Werk' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(mocks.changeDate).toHaveBeenCalledWith({
        id: 'o-1',
        data: { kind: 'PROMISED', date: '2026-03-02', reason: 'Werk' },
      }),
    )
  })

  it('WHEN a date is missing THEN the page says so and lists the history with user and reason', async () => {
    mocks.order = order({
      date_changes: [
        {
          id: 'c-1',
          kind: 'PROMISED',
          old_date: null,
          new_date: '2026-03-02',
          reason: null,
          user_name: 'Olga Owner',
          createdAt: '2026-02-01T08:00:00.000Z',
        },
      ],
    })
    open('o-1')
    expect(await screen.findByTestId('order-date-EXPECTED')).toHaveTextContent('orders.noDate')
    expect(screen.getByTestId('vehicle-order-date-history')).toHaveTextContent('Olga Owner')
  })

  it('WHEN the order is cancelled THEN it shows the reason and is read-only', async () => {
    mocks.order = order({ status: 'CANCELLED', cancel_reason: 'Doppelt bestellt' })
    open('o-1')
    expect(await screen.findByTestId('vehicle-order-cancel-reason')).toBeInTheDocument()
    expect(field('orders.fields.make')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'orders.markOrdered' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'orders.cancel' })).not.toBeInTheDocument()
  })

  it('WHEN accounting opens an order THEN it can read but not change it', async () => {
    mocks.role = 'ACCOUNTING'
    mocks.order = order()
    open('o-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'VO-2026-0001' })).toBeInTheDocument()
    expect(field('orders.fields.make')).toBeDisabled()
    for (const name of ['orders.markOrdered', 'orders.copy', 'orders.cancel']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('WHEN the order cannot be loaded THEN it says so and offers a retry', () => {
    mocks.isError = true
    open('o-1')
    expect(screen.getByRole('alert')).toHaveTextContent('orders.loadFailed')
    fireEvent.click(screen.getByRole('button', { name: 'orders.retry' }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('WHEN cancel is chosen THEN a reason is required and reaches the order', async () => {
    mocks.order = order({ status: 'ORDERED', vendor_id: 'vendor-1' })
    open('o-1')
    fireEvent.click(await screen.findByRole('button', { name: 'orders.cancel' }))
    const dialog = screen.getByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: 'orders.cancelDialog.submit' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Doppelt bestellt' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith({ id: 'o-1', reason: 'Doppelt bestellt', depositChecked: false }))
  })

  it('WHEN an order with a noted deposit is cancelled THEN the dialog names it and it counts as checked', async () => {
    mocks.order = order({ status: 'ORDERED', vendor_id: 'vendor-1', deposit_note: '500 bar' })
    open('o-1')
    fireEvent.click(await screen.findByRole('button', { name: 'orders.cancel' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('orders.cancelDialog.deposit')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Modell entfällt' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'orders.cancelDialog.submit' }))
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith({ id: 'o-1', reason: 'Modell entfällt', depositChecked: true }))
  })

  it('WHEN the page is left during the first save THEN the order is stored and the user is not pulled back', async () => {
    let answer: (value: object) => void = () => {}
    mocks.create.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    open('new')
    fireEvent.change(field('orders.fields.make'), { target: { value: 'VW' } })
    fireEvent.change(field('orders.fields.model'), { target: { value: 'Golf' } })
    fireEvent.click(screen.getByText('elsewhere'))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    await act(async () => answer(order()))
    expect(await screen.findByText('dashboard-page')).toBeInTheDocument()
    expect(screen.queryByLabelText('orders.fields.make')).not.toBeInTheDocument()
  })

  it('WHEN the page is left with incomplete input THEN it asks and leaves only on discard', async () => {
    open('new')
    fireEvent.change(field('orders.fields.make'), { target: { value: 'VW' } })
    fireEvent.click(screen.getByText('elsewhere'))
    const dialog = await screen.findByRole('alertdialog')
    expect(screen.queryByText('dashboard-page')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'purchase.leave.discard' }))
    expect(await screen.findByText('dashboard-page')).toBeInTheDocument()
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('WHEN an untouched new order is left THEN nothing is asked', async () => {
    open('new')
    fireEvent.click(screen.getByText('elsewhere'))
    expect(await screen.findByText('dashboard-page')).toBeInTheDocument()
  })

  it('WHEN an option has a price but no description THEN it is not saved as complete', async () => {
    mocks.order = order()
    open('o-1')
    fireEvent.click(await screen.findByRole('button', { name: 'orders.options.add' }))
    fireEvent.change(field('orders.options.code'), { target: { value: 'PDC' } })
    expect(screen.getByRole('status')).toHaveTextContent('orders.save.incomplete')
    expect(field('orders.options.text')).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field('orders.options.text'), { target: { value: 'Parksensoren' } })
    await waitFor(
      () =>
        expect(mocks.update).toHaveBeenCalledWith({
          id: 'o-1',
          data: expect.objectContaining({ options: [expect.objectContaining({ code: 'PDC', text: 'Parksensoren' })] }),
        }),
      { timeout: 3000 },
    )
  })

  it('WHEN an open order is shown THEN Strg+K offers to change each of its two dates', async () => {
    mocks.order = order()
    open('o-1')
    await screen.findByTestId('order-date-PROMISED')
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'vehicle_order', id: 'o-1' }))
    const dates = palette.result.current.filter((action) => action.id.startsWith('vehicleOrder.changeDate'))
    expect(dates.map((action) => action.label)).toEqual([
      'orders.dates.change: orders.dates.PROMISED',
      'orders.dates.change: orders.dates.EXPECTED',
    ])
    act(() => dates[1].onSelect())
    expect(screen.getByTestId('vehicle-order-date-dialog')).toHaveTextContent('orders.dates.EXPECTED')
  })
})
