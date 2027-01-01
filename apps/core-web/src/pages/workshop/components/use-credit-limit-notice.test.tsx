import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { dismissCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import { CreditLimitDialog } from '@/pages/sales-orders/CreditLimitDialog'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { useCreditLimitNotice } from './use-credit-limit-notice'

const mocks = vi.hoisted(() => ({ permissions: new Set<string>(), fetch: vi.fn(), confirm: vi.fn(), info: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true, permissions: mocks.permissions }) }))
vi.mock('@/api/workshop/credit-limit', () => ({
  fetchWorkshopCreditLimit: () => mocks.fetch(),
  confirmWorkshopCreditLimit: (orderId: string, reason: string) => mocks.confirm(orderId, reason),
}))
vi.mock('@/api/sales-orders', () => ({
  useAdvanceSalesOrderStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateInvoiceFromOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: (message: string) => mocks.info(message) } }))

const payer = (documentAmount: string) => ({
  payers: [{ payerId: 'p', payerName: 'Flotte GmbH', limit: '5000.00', used: '4800.00', documentAmount }],
})

function order(status: string, lines: number) {
  return { id: 'wo-1', status, customer_id: 'c', bill_to_customer_id: null, tasks: Array(lines).fill({ id: 't' }) } as unknown as WorkshopOrder
}

function Notices({ status }: { status: string }) {
  const [lines, setLines] = useState(1)
  const notices = useCreditLimitNotice(order(status, lines))
  return (
    <>
      <DocumentNotices notices={notices} />
      <button type="button" onClick={() => setLines((count) => count + 1)}>
        add line
      </button>
    </>
  )
}

function renderPage(status = 'IN_PROGRESS', url = '/workshop/orders/wo-1') {
  return renderWithQueryClient(
    <MemoryRouter initialEntries={[url]}>
      <Notices status={status} />
      <CreditLimitDialog />
    </MemoryRouter>,
  )
}

registerGermanUiForTests()

describe('useCreditLimitNotice (AUT-4907)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.permissions = new Set(['workshop.order.update'])
    mocks.fetch.mockResolvedValue(payer('6000.00'))
    mocks.confirm.mockResolvedValue({ payers: [] })
  })
  afterEach(() => {
    act(() => dismissCreditLimitWarning())
    cleanup()
  })

  it('WHEN a released order is above the limit THEN the adviser sees the hint and confirms it with a reason', async () => {
    renderPage()
    expect(await screen.findByTestId('order-credit-limit')).toHaveTextContent('Kreditlimit überschritten')
    // Opening the page does not ask by itself.
    expect(screen.queryByTestId('credit-limit-dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Begründen' }))
    const dialog = await screen.findByTestId('credit-limit-dialog')
    expect(dialog).toHaveTextContent(/6\.000,00/)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Stammkunde' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem fortfahren' }))

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith('wo-1', 'Stammkunde'))
  })

  it('WHEN added work raises the amount while the page is open THEN the reason is asked for', async () => {
    renderPage()
    await screen.findByTestId('order-credit-limit')
    mocks.fetch.mockResolvedValue(payer('6500.00'))

    fireEvent.click(screen.getByText('add line'))

    expect(await screen.findByTestId('credit-limit-dialog')).toHaveTextContent(/6\.500,00/)
  })

  it('WHEN the amount stays THEN nothing is asked again', async () => {
    renderPage()
    await screen.findByTestId('order-credit-limit')

    fireEvent.click(screen.getByText('add line'))

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('credit-limit-dialog')).not.toBeInTheDocument()
  })

  it('WHEN Strg+K runs the action with nothing to confirm THEN it says so', async () => {
    mocks.fetch.mockResolvedValue({ payers: [] })
    renderPage('INTAKE', '/workshop/orders/wo-1?action=workOrder.confirmCreditLimit')

    await waitFor(() => expect(mocks.info).toHaveBeenCalledWith('Kein Kreditlimit zu bestätigen.'))
  })

  it.each([
    ['a user without the right', new Set<string>(), 'IN_PROGRESS'],
    ['a finished order', new Set(['workshop.order.update']), 'COMPLETED'],
  ])('WHEN it is %s THEN no amounts are asked for or shown', async (_name, permissions, status) => {
    mocks.permissions = permissions
    renderPage(status)

    await act(async () => undefined)
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(screen.queryByTestId('order-credit-limit')).not.toBeInTheDocument()
  })
})
