import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import type { VehicleOrder } from '@/api/vehicle-orders'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { VehicleOrderCustomer } from './VehicleOrderCustomer'

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as string,
  setCustomer: vi.fn(),
  withdraw: vi.fn(),
  reopen: vi.fn(),
  upload: vi.fn(),
  fetchDocument: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('react-i18next', () => {
  const t = (key: string) => key
  const value = { t, i18n: { language: 'de' } }
  return { useTranslation: () => value }
})
vi.mock('@/pages/vehicle-stock/useVehicleSaleSeller', () => ({
  useSellerEmployees: () => [{ id: 'e-1', name: 'Sam Seller' }],
}))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: object) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'c-1' })}>
      pick-customer
    </button>
  ),
}))
vi.mock('@/api/vehicle-orders', () => ({
  useSetVehicleOrderCustomer: () => ({ mutateAsync: mocks.setCustomer, isPending: false }),
  useWithdrawVehicleOrder: () => ({ mutateAsync: mocks.withdraw, isPending: false }),
  useReopenVehicleOrder: () => ({ mutateAsync: mocks.reopen }),
  useUploadVehicleOrderDocument: () => ({ mutateAsync: mocks.upload, isPending: false }),
  fetchVehicleOrderDocument: mocks.fetchDocument,
}))

const stockOrder = {
  id: 'o-1',
  status: 'ORDERED',
  customer_id: null,
  customer_name: null,
  agreed_price_gross: null,
  seller_employee_id: null,
  contract_date: null,
  deposit_note: null,
  signature_state: 'NONE',
  documents: [],
  customer_changes: [],
}
const customerOrder = {
  ...stockOrder,
  customer_id: 'c-1',
  customer_name: 'Erika Muster',
  agreed_price_gross: '34800.00',
  seller_employee_id: 'e-1',
}
const signedOrder = {
  ...customerOrder,
  signature_state: 'SIGNED',
  contract_date: '2026-03-01',
  documents: [
    { id: 'd-1', version: 1, signed_on: '2026-03-01', customer_name: 'Erika Muster', size_bytes: 10 },
  ],
}

const show = (order: object) =>
  render(
    <>
      <EntityActionConfirmHost />
      <VehicleOrderCustomer order={order as VehicleOrder} flush={async () => true} />
    </>,
  )

const button = (name: string) => screen.queryByRole('button', { name })
const submit = (dialog: HTMLElement, name: string) => within(dialog).getByRole('button', { name })

beforeEach(() => {
  mocks.role = 'ADMIN'
  for (const mock of [mocks.setCustomer, mocks.withdraw, mocks.reopen, mocks.upload, mocks.fetchDocument]) {
    mock.mockReset()
    mock.mockResolvedValue({})
  }
})
afterEach(cleanup)

describe('VehicleOrderCustomer (AUT-4548)', () => {
  it('WHEN a stock order is shown THEN it offers only to assign a customer', () => {
    show(stockOrder)
    expect(screen.getByText('orders.forStock')).toBeInTheDocument()
    expect(button('orders.customer.assign')).toBeEnabled()
    for (const name of ['edit', 'upload', 'reopen', 'withdraw']) {
      expect(button(`orders.customer.${name}`)).not.toBeInTheDocument()
    }
    expect(screen.queryByTestId('vehicle-order-signature')).not.toBeInTheDocument()
  })

  it('WHEN a customer is assigned THEN the price is required before it saves', async () => {
    show(stockOrder)
    fireEvent.click(button('orders.customer.assign')!)
    const dialog = await screen.findByTestId('vehicle-order-customer-dialog')
    expect(within(dialog).getByText('orders.customer.customerMissing')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'pick-customer' }))
    expect(within(dialog).getByText('orders.customer.priceMissing')).toBeInTheDocument()
    expect(submit(dialog, 'orders.customer.save')).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox', { name: /orders.customer.price/ }), {
      target: { value: '34800' },
    })
    fireEvent.click(submit(dialog, 'orders.customer.save'))
    await waitFor(() =>
      expect(mocks.setCustomer).toHaveBeenCalledWith({
        id: 'o-1',
        data: { customer_id: 'c-1', agreed_price_gross: 34800, seller_employee_id: null, deposit_note: null },
      }),
    )
  })

  it('WHEN the order is signed THEN price and customer are locked and the PDF can be opened', async () => {
    mocks.fetchDocument.mockRejectedValue(new Error('gone'))
    show(signedOrder)
    expect(screen.getByTestId('vehicle-order-signature')).toHaveTextContent('orders.customer.signature.SIGNED')
    expect(screen.getByTestId('vehicle-order-customer')).toHaveTextContent('Sam Seller')
    expect(button('orders.customer.upload')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /orders.customer.openDocument/ }))
    await waitFor(() => expect(mocks.fetchDocument).toHaveBeenCalledWith('o-1', 'd-1'))
  })

  it('WHEN a deposit is noted after signing THEN the price stays read-only and the note is saved', async () => {
    show(signedOrder)
    fireEvent.click(button('orders.customer.edit')!)
    const dialog = await screen.findByTestId('vehicle-order-customer-dialog')
    expect(within(dialog).getByLabelText(/orders.customer.price/)).toHaveAttribute('readonly')
    fireEvent.change(within(dialog).getByLabelText('orders.customer.depositNote'), { target: { value: '1000 Bank' } })
    fireEvent.click(submit(dialog, 'orders.customer.save'))
    await waitFor(() =>
      expect(mocks.setCustomer).toHaveBeenCalledWith({
        id: 'o-1',
        data: { customer_id: 'c-1', agreed_price_gross: 34800, seller_employee_id: 'e-1', deposit_note: '1000 Bank' },
      }),
    )
  })

  it('WHEN Strg+K is used on a signed order THEN it opens the newest signed PDF', async () => {
    mocks.fetchDocument.mockRejectedValue(new Error('gone'))
    const newest = { ...signedOrder.documents[0], id: 'd-2', version: 2 }
    show({ ...signedOrder, documents: [newest, ...signedOrder.documents] })
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'vehicle_order', id: 'o-1' }))
    const open = palette.result.current.filter((item) => item.label === 'orders.customer.openDocument')
    expect(open).toHaveLength(1)
    act(() => open[0]!.onSelect())
    await waitFor(() => expect(mocks.fetchDocument).toHaveBeenCalledWith('o-1', 'd-2'))
  })

  it('WHEN a signed order is changed THEN a reason is required', async () => {
    show(signedOrder)
    fireEvent.click(button('orders.customer.reopen')!)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('button', { name: 'orders.customer.reopen' })).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Neuer Preis' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'orders.customer.reopen' }))
    await waitFor(() => expect(mocks.reopen).toHaveBeenCalledWith({ id: 'o-1', reason: 'Neuer Preis' }))
  })

  it('WHEN the order was opened again THEN it says a new signature is needed and keeps the old PDF', () => {
    show({ ...signedOrder, signature_state: 'REOPENED' })
    expect(screen.getByTestId('vehicle-order-signature')).toHaveTextContent('orders.customer.signature.REOPENED')
    expect(screen.getByTestId('vehicle-order-documents')).toHaveTextContent('orders.customer.version')
    expect(button('orders.customer.edit')).toBeEnabled()
    expect(button('orders.customer.upload')).toBeEnabled()
  })

  it('WHEN a signed PDF is uploaded THEN file and signing date are required', async () => {
    show(customerOrder)
    fireEvent.click(button('orders.customer.upload')!)
    const dialog = await screen.findByTestId('vehicle-order-upload-dialog')
    expect(within(dialog).getByText('orders.customer.fileMissing')).toBeInTheDocument()
    const file = new File(['%PDF-1.4'], 'signed.pdf', { type: 'application/pdf' })
    fireEvent.change(within(dialog).getByLabelText(/orders.customer.file/), { target: { files: [file] } })
    expect(within(dialog).getByText('orders.customer.signedOnMissing')).toBeInTheDocument()
    expect(submit(dialog, 'orders.customer.save')).toBeDisabled()
    expect(mocks.upload).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText(/orders.customer.signedOn/), { target: { value: '01.03.2026' } })
    fireEvent.blur(within(dialog).getByLabelText(/orders.customer.signedOn/))
    fireEvent.click(submit(dialog, 'orders.customer.save'))
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith({ id: 'o-1', file, signedOn: '2026-03-01' }))
  })

  it('WHEN a customer with a noted deposit withdraws THEN the deposit must be checked', async () => {
    show({ ...customerOrder, deposit_note: '1000 per transfer' })
    fireEvent.click(button('orders.customer.withdraw')!)
    const dialog = await screen.findByTestId('vehicle-order-withdraw-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Finanzierung abgelehnt' } })
    expect(within(dialog).getByText('orders.customer.depositUnchecked')).toBeInTheDocument()
    expect(submit(dialog, 'orders.customer.withdrawSubmit')).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(submit(dialog, 'orders.customer.withdrawSubmit'))
    await waitFor(() =>
      expect(mocks.withdraw).toHaveBeenCalledWith({ id: 'o-1', reason: 'Finanzierung abgelehnt', depositChecked: true }),
    )
  })

  it('WHEN the server refuses THEN the dialog stays open', async () => {
    mocks.withdraw.mockRejectedValue(new Error('changed'))
    show(customerOrder)
    fireEvent.click(button('orders.customer.withdraw')!)
    const dialog = await screen.findByTestId('vehicle-order-withdraw-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'x' } })
    fireEvent.click(submit(dialog, 'orders.customer.withdrawSubmit'))
    await waitFor(() => expect(mocks.withdraw).toHaveBeenCalled())
    expect(screen.getByTestId('vehicle-order-withdraw-dialog')).toBeInTheDocument()
  })

  it('WHEN an order of a former customer is shown THEN the history names them with the reason', () => {
    show({
      ...stockOrder,
      customer_changes: [
        {
          id: 'h-1',
          kind: 'WITHDRAWN',
          customer_name: 'Erika Muster',
          reason: 'Finanzierung abgelehnt',
          user_name: 'Sam',
          createdAt: '2026-03-02T10:00:00.000Z',
        },
      ],
    })
    expect(screen.getByTestId('vehicle-order-customer-history')).toHaveTextContent('Erika Muster')
    expect(screen.getByTestId('vehicle-order-customer-history')).toHaveTextContent('Finanzierung abgelehnt')
  })

  it('WHEN accounting reads an order THEN it can open the PDF but change nothing', () => {
    mocks.role = 'ACCOUNTING'
    show(signedOrder)
    expect(screen.getByRole('button', { name: /orders.customer.openDocument/ })).toBeEnabled()
    for (const name of ['reopen', 'withdraw']) {
      expect(button(`orders.customer.${name}`)).not.toBeInTheDocument()
    }
  })
})
