import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CreditLimitDialog } from './CreditLimitDialog'
import { openCreditLimitWarning, setCreditLimitWarning } from './credit-limit-warning-store'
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

function Confirm() {
  const advance = useSalesOrderAdvanceStatusHandler()
  return (
    <>
      <button type="button" onClick={() => void advance('so-1', 'CONFIRMED')}>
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
