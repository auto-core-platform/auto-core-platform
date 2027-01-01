import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CreditLimitDialog } from './CreditLimitDialog'
import { openCreditLimitWarning, setCreditLimitWarning } from '@/features/credit-limit/credit-limit-warning-store'
import { registerOrderFlush } from './sales-order-edit-flush'
import { useSalesOrderAdvanceStatusHandler } from './use-sales-order-advance-status-handler'

const mutateAsync = vi.fn()
const toastError = vi.fn()
const createInvoice = vi.fn()
const openDraft = vi.fn()
vi.mock('@/api/sales-orders', () => ({
  useAdvanceSalesOrderStatus: () => ({ mutateAsync, isPending: false }),
  useCreateInvoiceFromOrder: () => ({ mutateAsync: createInvoice, isPending: false }),
}))
vi.mock('@/pages/sales/invoice-draft-editor-navigation', () => ({
  requestInvoiceDraftEditorNavigation: (id: string) => openDraft(id),
}))
vi.mock('sonner', () => ({ toast: { error: (message: string) => toastError(message), success: vi.fn() } }))

const overLimit = Object.assign(new Error('over'), {
  status: 409,
  data: {
    code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
    params: { limit: 1500, used: 900, documentAmount: 2000, currency: 'EUR' },
  },
})

const onDone = vi.fn(async () => undefined)
function Confirm() {
  const advance = useSalesOrderAdvanceStatusHandler()
  return (
    <>
      <button type="button" onClick={() => void advance('so-1', 'CONFIRMED', onDone)}>
        confirm
      </button>
      <CreditLimitDialog />
    </>
  )
}

async function openWarning() {
  mutateAsync.mockRejectedValueOnce(overLimit)
  render(<Confirm />)
  fireEvent.click(screen.getByRole('button', { name: 'confirm' }))
  return screen.findByTestId('credit-limit-dialog')
}

registerGermanUiForTests()

describe('CreditLimitDialog (AUT-4520)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    act(() => setCreditLimitWarning(null))
    cleanup()
  })

  it('WHEN the step goes through with a reason THEN what follows it runs, not before', async () => {
    const dialog = await openWarning()
    expect(onDone).not.toHaveBeenCalled()
    mutateAsync.mockResolvedValueOnce('so-1')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Stammkunde' } })
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.creditLimit.submit }))
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenLastCalledWith({ orderId: 'so-1', status: 'CONFIRMED', creditLimitReason: 'Stammkunde' })
  })

  it.each([[true, 1], [false, 0]])('WHEN saving the open lines answers %s THEN the status is sent %i times', async (saved, times) => {
    mutateAsync.mockResolvedValueOnce('so-1')
    const unregister = registerOrderFlush('so-1', async () => saved)
    render(<Confirm />)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'confirm' })))
    expect(mutateAsync).toHaveBeenCalledTimes(times)
    expect(onDone).toHaveBeenCalledTimes(times)
    unregister()
    mutateAsync.mockReset()
  })

  it('shows limit, used amount and this document', async () => {
    const dialog = await openWarning()

    expect(dialog).toHaveTextContent(/Kreditlimit.*1\.500,00/)
    expect(dialog).toHaveTextContent(/900,00/)
    expect(dialog).toHaveTextContent(/2\.000,00/)
    expect(toastError).not.toHaveBeenCalled()
  })

  it('needs a reason and then repeats the step with it', async () => {
    await openWarning()
    const submit = screen.getByRole('button', { name: 'Trotzdem fortfahren' })
    expect(submit).toBeDisabled()
    expect(submit).toHaveAccessibleDescription()

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Chef sagt ja ' } })
    mutateAsync.mockResolvedValueOnce(undefined)
    fireEvent.click(submit)

    await waitFor(() => expect(screen.queryByTestId('credit-limit-dialog')).not.toBeInTheDocument())
    expect(mutateAsync).toHaveBeenLastCalledWith({ orderId: 'so-1', status: 'CONFIRMED', creditLimitReason: 'Chef sagt ja' })
  })

  it('repeats a refused "create invoice" with the reason and opens the draft', async () => {
    render(<CreditLimitDialog />)
    act(() => void openCreditLimitWarning(overLimit, { orderId: 'so-1' }))
    await screen.findByTestId('credit-limit-dialog')
    createInvoice.mockResolvedValueOnce({ id: 'inv-1' })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Barzahlung' } })
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem fortfahren' }))

    await waitFor(() => expect(openDraft).toHaveBeenCalledWith('inv-1'))
    expect(createInvoice).toHaveBeenCalledWith({ orderId: 'so-1', creditLimitReason: 'Barzahlung' })
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('stays open and shows the error when the second try fails', async () => {
    await openWarning()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Grund' } })
    mutateAsync.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem fortfahren' }))

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('credit-limit-dialog')).toBeInTheDocument()
  })
})
