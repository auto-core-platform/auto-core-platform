import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import { CreditLimitDialog } from '@/pages/sales-orders/CreditLimitDialog'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { withCreditLimitReason } from './credit-limit'

const fetchCheck = vi.fn()
vi.mock('@/api/workshop/credit-limit', () => ({
  fetchWorkshopCreditLimit: (orderId: string) => fetchCheck(orderId),
  confirmWorkshopCreditLimit: vi.fn(),
}))
vi.mock('@/api/sales-orders', () => ({
  useAdvanceSalesOrderStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateInvoiceFromOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const refusal = Object.assign(new Error('over'), {
  status: 409,
  data: {
    code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
    params: { orderId: 'wo-1', payerName: 'Flotte GmbH', limit: '5000.00', used: '4800.00', documentAmount: '6000.00', currency: 'EUR' },
  },
})

const send = vi.fn()
async function releaseAndAsk() {
  send.mockRejectedValueOnce(refusal).mockResolvedValueOnce('released')
  let result: Promise<unknown> = Promise.resolve()
  act(() => {
    result = withCreditLimitReason(send)
    result.catch(() => undefined)
  })
  return { result, dialog: await screen.findByTestId('credit-limit-dialog') }
}

registerGermanUiForTests()

describe('withCreditLimitReason (AUT-4907)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    send.mockReset()
    fetchCheck.mockResolvedValue({ payers: [] })
    renderWithQueryClient(<CreditLimitDialog />)
  })
  afterEach(() => {
    act(() => dismissCreditLimitWarning())
    cleanup()
  })

  it('WHEN the release is refused THEN payer, limit, used amount and this order are shown and a reason repeats it', async () => {
    const { result, dialog } = await releaseAndAsk()

    expect(dialog).toHaveTextContent('Flotte GmbH')
    expect(dialog).toHaveTextContent(/5\.000,00/)
    expect(dialog).toHaveTextContent(/4\.800,00/)
    expect(dialog).toHaveTextContent(/6\.000,00/)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' Stammkunde ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem fortfahren' }))

    await expect(result).resolves.toBe('released')
    expect(send).toHaveBeenLastCalledWith({ creditLimitReason: 'Stammkunde' })
    await waitFor(() => expect(screen.queryByTestId('credit-limit-dialog')).not.toBeInTheDocument())
  })

  it('WHEN the adviser goes back THEN nothing is sent again and the refusal stands', async () => {
    const { result, dialog } = await releaseAndAsk()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }))

    await expect(result).rejects.toBe(refusal)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('WHEN several payers are above their limit THEN each one is listed', async () => {
    fetchCheck.mockResolvedValue({
      payers: [
        { payerId: 'a', payerName: 'Flotte GmbH', limit: '5000.00', used: '4800.00', documentAmount: '6000.00' },
        { payerId: 'b', payerName: 'Hersteller AG', limit: '100.00', used: '0.00', documentAmount: '240.00' },
      ],
    })
    const { dialog } = await releaseAndAsk()

    expect(fetchCheck).toHaveBeenCalledWith('wo-1')
    expect(dialog).toHaveTextContent('Flotte GmbH')
    expect(dialog).toHaveTextContent('Hersteller AG')
    expect(dialog).toHaveTextContent(/240,00/)
  })

  it('WHEN the same step is sent again for another question THEN the reason is kept', async () => {
    const held = {}
    send.mockRejectedValueOnce(refusal).mockResolvedValue('released')
    let first: Promise<unknown> = Promise.resolve()
    act(() => {
      first = withCreditLimitReason(send, held)
    })
    const dialog = await screen.findByTestId('credit-limit-dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Stammkunde' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem fortfahren' }))
    await first

    await withCreditLimitReason(send, held)

    expect(send).toHaveBeenLastCalledWith({ creditLimitReason: 'Stammkunde' })
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('WHEN the step fails for another reason THEN no dialog opens', async () => {
    const other = new Error('offline')
    send.mockRejectedValueOnce(other)

    await expect(withCreditLimitReason(send)).rejects.toBe(other)
    expect(screen.queryByTestId('credit-limit-dialog')).not.toBeInTheDocument()
  })
})
