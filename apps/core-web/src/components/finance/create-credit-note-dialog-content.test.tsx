import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { CreateCreditNoteDialog } from './create-credit-note-dialog-content'

const mocks = vi.hoisted(() => ({
  creditContext: undefined as { remainingLines: unknown[] } | undefined,
  toastError: vi.fn(),
  mutateAsync: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))
vi.mock('@/api/useCreditNotes', () => ({
  useCreateCreditNote: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  useInvoiceCreditContext: () => ({ data: mocks.creditContext, isLoading: false }),
}))

const invoice = {
  id: 'inv-1',
  invoice_number: 'RE-2026-0001',
  date: '2026-03-01T00:00:00.000Z',
  tax_mode: 'STANDARD',
  items: [],
} as unknown as Invoice

function renderDialog(forInvoice: Invoice = invoice) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateCreditNoteDialog invoice={forInvoice} open onOpenChange={vi.fn()} onCreated={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe('CreateCreditNoteDialog date field (AUT-1336)', () => {
  afterEach(cleanup)

  it('WHEN the dialog opens THEN the date cannot be picked after today and Create is enabled', () => {
    renderDialog()

    expect(screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeEnabled()
  })

  it('WHEN a future date is typed THEN a hint is shown and Create is disabled', () => {
    renderDialog()

    const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
    fireEvent.change(dateInput, { target: { value: '2099-06-01' } })

    expect(screen.getByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeVisible()
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
  })

  it('AUT-1337: WHEN a date before the invoice date is typed THEN min, field hint and disabled Create show', () => {
    renderDialog()

    const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
    fireEvent.change(dateInput, { target: { value: '2026-02-28' } })

    expect(screen.getByRole('alert')).toHaveTextContent(deFinance.creditNotes.createDialog.beforeInvoiceDateHint.split('{{')[0].trim())
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
  })

  it('WHEN the browser day lags behind the invoice day (site time zone) THEN the invoice date stays valid', () => {
    // 23:30 UTC on 9 Dec is already 10 Dec in Europe/Vienna, where the API dated the invoice.
    const originalTz = process.env.TZ
    process.env.TZ = 'UTC'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T23:30:00Z'))
    try {
      renderDialog({ ...invoice, date: '2026-12-10' } as Invoice)

      const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
      expect(dateInput).toHaveValue('10.12.2026')
      expect(dateInput).not.toHaveAttribute('aria-invalid', 'true')
      expect(screen.queryByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeNull()
      expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeEnabled()

      fireEvent.change(dateInput, { target: { value: '2026-12-11' } })
      expect(screen.getByText(deFinance.creditNotes.createDialog.futureDateHint)).toBeVisible()
    } finally {
      vi.useRealTimers()
      if (originalTz === undefined) delete process.env.TZ
      else process.env.TZ = originalTz
    }
  })
})

describe('CreateCreditNoteDialog required reason and quantities (AUT-1346)', () => {
  afterEach(() => {
    cleanup()
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  it('WHEN the reason field is shown THEN it is required, and the error clears once a reason is typed', async () => {
    renderDialog()
    const reason = screen.getByLabelText(deFinance.columns.reason)
    expect(reason).toHaveAttribute('aria-required', 'true')

    fireEvent.change(reason, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))
    expect(await screen.findByRole('alert')).toHaveTextContent(deFinance.creditNotes.createDialog.toast.reasonRequired)

    fireEvent.change(reason, { target: { value: 'Kulanz' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  const partialInvoice = {
    ...invoice,
    items: [{ id: 'item-1', description: 'Bremsbeläge', unit_price: '50.00' }],
  } as unknown as Invoice

  it.each([
    { name: 'no quantity entered', quantity: '', message: deFinance.creditNotes.createDialog.toast.partialRequired },
    { name: 'an invalid quantity', quantity: '99', message: deFinance.creditNotes.createDialog.toast.fixQuantities },
  ])('WHEN a partial credit has $name THEN an inline alert gets focus and no toast is shown', async ({ quantity, message }) => {
    mocks.creditContext = {
      remainingLines: [{ originalItemId: 'item-1', remainingQuantity: '2', remainingGross: '119.00' }],
    }
    renderDialog(partialInvoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Kulanz' } })
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }))
    if (quantity) {
      fireEvent.change(await screen.findByRole('textbox', { name: /Bremsbeläge/ }), { target: { value: quantity } })
    }

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    const alert = await screen.findByText(message)
    expect(alert).toHaveAttribute('role', 'alert')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })
})

describe('CreateCreditNoteDialog amount credit (AUT-1348)', () => {
  afterEach(() => {
    cleanup()
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  const amountInvoice = {
    ...invoice,
    items: [{ id: 'item-1', description: 'Anhängerkupplung', unit_price: '890.00', tax_rate: 20 }],
  } as unknown as Invoice
  const context = {
    remainingLines: [
      {
        originalItemId: 'item-1',
        remainingQuantity: '1.000',
        remainingNet: '890.00',
        remainingTax: '178.00',
        remainingGross: '1068.00',
      },
    ],
  }

  async function openAmountMode() {
    mocks.creditContext = context
    renderDialog(amountInvoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Kulanz Montage' } })
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modeAmount }))
    return screen.findByRole('textbox', { name: /Anhängerkupplung/ })
  }

  it('WHEN 200 EUR net is typed THEN the preview shows the gross and the draft is created with netAmount', async () => {
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    fireEvent.change(await openAmountMode(), { target: { value: '200' } })

    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('240')
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        invoiceId: 'inv-1',
        payload: expect.objectContaining({
          mode: 'PARTIAL',
          reason: 'Kulanz Montage',
          lines: [{ originalItemId: 'item-1', netAmount: '200.00' }],
        }),
      }),
    )
  })

  it('WHEN 10 percent is chosen THEN 89 EUR net is sent', async () => {
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    const input = await openAmountMode()
    fireEvent.click(screen.getByLabelText(deFinance.creditNotes.createDialog.amountUnit))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.unitPercent }))
    fireEvent.change(await screen.findByRole('textbox', { name: /Anhängerkupplung/ }), { target: { value: '10' } })
    expect(input).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ lines: [{ originalItemId: 'item-1', netAmount: '89.00' }] }),
        }),
      ),
    )
  })

  it.each([
    { name: 'no amount entered', value: '', message: deFinance.creditNotes.createDialog.toast.amountRequired },
    { name: 'an amount above the remaining net', value: '900', message: deFinance.creditNotes.createDialog.toast.fixAmounts },
  ])('WHEN there is $name THEN an inline alert is shown and nothing is sent', async ({ value, message }) => {
    const input = await openAmountMode()
    if (value) fireEvent.change(input, { target: { value } })

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0)
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('WHEN no line has an open amount THEN the empty state is shown', async () => {
    mocks.creditContext = {
      remainingLines: [{ ...context.remainingLines[0], remainingNet: '0.00', remainingQuantity: '0.000' }],
    }
    renderDialog(amountInvoice)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modeAmount }))

    expect(await screen.findByText(deFinance.creditNotes.createDialog.noAmountLines)).toBeVisible()
  })
})
