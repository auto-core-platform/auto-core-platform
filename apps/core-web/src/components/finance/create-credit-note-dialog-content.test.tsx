import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import { useBookingLock } from '@/api/usePostingLock'
import deFinance from '../../../../../locales/de/finance.json'
import { defaultCreditNoteDate } from '@/lib/credit-note-date'
import { addLocalDays } from '@/lib/format/timezone'
import { CreateCreditNoteDialog } from './create-credit-note-dialog-content'

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: vi.fn() }))

const mocks = vi.hoisted(() => ({
  creditContext: undefined as { remainingLines: unknown[]; coverageStatus?: string } | undefined,
  toastError: vi.fn(),
  mutateAsync: vi.fn(),
  propose: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))
vi.mock('@/api/useCreditNotes', () => ({
  useCreateCreditNote: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  useInvoiceCreditContext: () => ({ data: mocks.creditContext, isLoading: false }),
  fetchCreditDiscountProposal: mocks.propose,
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
    return screen.findByRole('textbox', { name: /Nachlass für Anhängerkupplung/ })
  }

  it('WHEN no amount is entered THEN an inline alert is shown and nothing is sent', async () => {
    await openAmountMode()

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    expect((await screen.findAllByText(deFinance.creditNotes.createDialog.toast.amountRequired)).length).toBeGreaterThan(0)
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

  it('WHEN a line was reduced by 100 percent THEN quantity mode no longer lists it', async () => {
    mocks.creditContext = {
      remainingLines: [{ ...context.remainingLines[0], remainingNet: '0.00', remainingTax: '0.00', remainingGross: '0.00' }],
    }
    renderDialog(amountInvoice)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }))

    expect(await screen.findByText(deFinance.creditNotes.createDialog.noPartialLines)).toBeVisible()
  })
})

describe('CreateCreditNoteDialog invoice with a negative line (AUT-2943)', () => {
  afterEach(() => {
    cleanup()
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  const negativeInvoice = {
    ...invoice,
    items: [
      { id: 'item-a', description: 'Lichtmaschine AT', unit_price: '300.00', tax_rate: 20 },
      { id: 'item-d', description: 'Altteilpfand Rückgabe', unit_price: '-50.00', tax_rate: 20 },
    ],
  } as unknown as Invoice
  const context = {
    remainingLines: [
      { originalItemId: 'item-a', remainingQuantity: '1.000', remainingNet: '300.00', remainingTax: '60.00', remainingGross: '360.00', originalQuantity: '1.000', originalNet: '300.00', originalTax: '60.00' },
      { originalItemId: 'item-d', remainingQuantity: '1.000', remainingNet: '-50.00', remainingTax: '-10.00', remainingGross: '-60.00', originalQuantity: '1.000', originalNet: '-50.00', originalTax: '-10.00' },
    ],
  }

  async function openPartial() {
    mocks.creditContext = context
    renderDialog(negativeInvoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Rückgabe' } })
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modePartial }))
  }

  it('WHEN the full credit is previewed THEN it shows 300,00 gross including the negative line', () => {
    mocks.creditContext = context
    renderDialog(negativeInvoice)
    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('300,00')
  })

  it('WHEN partial credit is chosen THEN the negative line is listed with its note and both lines add up', async () => {
    await openPartial()
    expect(await screen.findByTestId('credit-negative-line')).toHaveTextContent(deFinance.creditNotes.createDialog.negativeLine)
    fireEvent.change(await screen.findByRole('textbox', { name: /Lichtmaschine AT/ }), { target: { value: '1' } })
    fireEvent.change(screen.getByRole('textbox', { name: /Altteilpfand/ }), { target: { value: '1' } })
    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('300,00')
  })

  it('WHEN only the negative line has a quantity THEN a blocker with the next step shows and nothing is sent', async () => {
    await openPartial()
    fireEvent.change(await screen.findByRole('textbox', { name: /Altteilpfand/ }), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))
    expect(await screen.findByText(deFinance.creditNotes.createDialog.toast.negativeOnly)).toHaveAttribute('role', 'alert')
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('WHEN price reduction is chosen THEN the negative line is not offered', async () => {
    mocks.creditContext = context
    renderDialog(negativeInvoice)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deFinance.creditNotes.createDialog.modeAmount }))
    expect(await screen.findByRole('textbox', { name: /Nachlass für Lichtmaschine AT/ })).toBeVisible()
    expect(screen.queryByRole('textbox', { name: /Altteilpfand/ })).toBeNull()
  })
  it('WHEN nothing is left to credit (+50 and -50 remain) THEN Create is disabled with a visible reason', () => {
    mocks.creditContext = { ...context, coverageStatus: 'FULLY_CREDITED' }
    renderDialog(negativeInvoice)
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.creditNotes.createDialog.fullyCredited)
  })
})

describe('CreateCreditNoteDialog default date and fiscal lock (AUT-2944)', () => {
  it('WHEN the browser day lags behind the site day THEN the pre-filled site today is valid', () => {
    // 23:30 UTC on 9 Dec is already 10 Dec in Europe/Vienna; the invoice is from November.
    const originalTz = process.env.TZ
    process.env.TZ = 'UTC'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T23:30:00Z'))
    try {
      renderDialog({ ...invoice, date: '2026-11-21T00:00:00.000Z' } as Invoice)

      const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
      expect(dateInput).toHaveValue('10.12.2026')
      expect(dateInput).not.toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeEnabled()
    } finally {
      if (originalTz === undefined) delete process.env.TZ
      else process.env.TZ = originalTz
    }
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('WHEN the invoice is from last month THEN the date is pre-filled with today, not the invoice date', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'))
    renderDialog({ ...invoice, date: '2026-11-21T00:00:00.000Z' } as Invoice)

    expect(screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)).toHaveValue('19.12.2026')
  })

  it('WHEN the API answers FISCAL_PERIOD_LOCKED THEN the field names the lock day and a later date clears it', async () => {
    // Dates derive from today in the site time zone (no fixed date): the lock day is yesterday..
    const today = defaultCreditNoteDate('2026-11-21', 'Europe/Vienna')
    const lockDay = addLocalDays(today, -1)
    mocks.mutateAsync.mockRejectedValueOnce({
      response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay } },
    })
    renderDialog({ ...invoice, date: '2026-11-21T00:00:00.000Z' } as Invoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Mangel' } })
    fireEvent.change(screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate), { target: { value: lockDay } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    const hint = await screen.findByText(/^Bis \d{2}\.\d{2}\.\d{4} gesperrt\. Bitte ein späteres Datum wählen\.$/)
    const dateInput = screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate)
    expect(hint).toHaveAttribute('role', 'alert')
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()

    fireEvent.change(dateInput, { target: { value: today } })
    expect(dateInput).not.toHaveAttribute('aria-invalid', 'true')
  })
})

describe('CreateCreditNoteDialog with a month in closing (AUT-4901)', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.mocked(useBookingLock).mockReturnValue(undefined)
  })

  it.each([
    ['may not book in it', '2026-11-30', 'November ist im Abschluss, Buchung ab 01.12.', true],
    ['may still book in it', null, 'November ist im Abschluss, Buchung zählt noch zum November.', false],
  ])('WHEN the person %s THEN the date field says so', (_case, lockDay, text, refused) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
    vi.mocked(useBookingLock).mockReturnValue({ lockDay, lockedUntil: null, closingUntil: '2026-11-30' })
    renderDialog({ ...invoice, date: '2026-11-10T00:00:00.000Z' } as Invoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Mangel' } })
    fireEvent.change(screen.getByLabelText(deFinance.creditNotes.createDialog.creditDate), { target: { value: '2026-11-28' } })

    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: deFinance.actions.createDraft }).disabled).toBe(refused)
  })
})

describe('CreateCreditNoteDialog total discount and combined lines (AUT-2950)', () => {
  afterEach(() => {
    cleanup()
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  const texts = deFinance.creditNotes.createDialog
  const twoLines = {
    ...invoice,
    items: [
      { id: 'item-1', description: 'Bremsbeläge', unit_price: '100.00', tax_rate: 20 },
      { id: 'item-2', description: 'Ölfilter', unit_price: '50.00', tax_rate: 10 },
    ],
  } as unknown as Invoice
  const remaining = (originalItemId: string, net: string, tax: string, gross: string) => ({
    originalItemId,
    originalQuantity: '1.000',
    originalNet: net,
    originalTax: tax,
    remainingQuantity: '1.000',
    remainingNet: net,
    remainingTax: tax,
    remainingGross: gross,
  })
  const proposal = {
    lines: [
      { originalItemId: 'item-1', netAmount: '12.50' },
      { originalItemId: 'item-2', netAmount: '6.36' },
    ],
    discountNet: '18.86',
    discountGross: '22.00',
    eligibleNet: '150.00',
    totalGross: '22.00',
  }

  async function open() {
    mocks.creditContext = {
      remainingLines: [remaining('item-1', '100.00', '20.00', '120.00'), remaining('item-2', '50.00', '5.00', '55.00')],
    }
    renderDialog(twoLines)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Kulanz' } })
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: texts.modeAmount }))
    await screen.findByRole('textbox', { name: /Nachlass für Ölfilter/ })
  }

  const total = () => screen.getByLabelText(texts.totalDiscount)
  const amountOf = (name: string) => screen.getByRole('textbox', { name: `Nachlass für ${name}` })

  it('WHEN a gross total is typed THEN the lines are filled and sent, and the preview is the server total', async () => {
    mocks.propose.mockResolvedValue(proposal)
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    await open()

    fireEvent.change(total(), { target: { value: '22' } })
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.discountPending)

    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))
    expect(mocks.propose).toHaveBeenCalledWith('inv-1', { unit: 'GROSS', value: '22.00', quantityLines: [] })
    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('22,00')

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload.lines).toEqual([
      { originalItemId: 'item-1', netAmount: '12.50' },
      { originalItemId: 'item-2', netAmount: '6.36' },
    ])
  })

  it('WHEN the unit is switched THEN the total is converted and the lines stay', async () => {
    mocks.propose.mockResolvedValue(proposal)
    await open()
    fireEvent.change(total(), { target: { value: '22' } })
    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))

    fireEvent.click(screen.getByRole('radio', { name: texts.unitNet }))
    expect(total()).toHaveValue('18,86')
    fireEvent.click(screen.getByRole('radio', { name: texts.unitPercent }))
    expect(total()).toHaveValue('12,57')
    expect(amountOf('Bremsbeläge')).toHaveValue('12,50')
    expect(mocks.propose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['gross', texts.unitGross],
    ['net', texts.unitNet],
  ])('WHEN a %s total above 100 is switched to percent THEN no error shows and Create stays enabled', async (_, unit) => {
    mocks.propose.mockResolvedValue({ ...proposal, discountNet: '105.00', discountGross: '120.00', totalGross: '120.00' })
    await open()
    fireEvent.click(screen.getByRole('radio', { name: unit }))
    fireEvent.change(total(), { target: { value: '120' } })
    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))

    fireEvent.click(screen.getByRole('radio', { name: texts.unitPercent }))

    expect(total()).toHaveValue('70,00')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeEnabled()
  })

  it('WHEN a new total is switched before its proposal arrives THEN the lines of the old total are cleared', async () => {
    mocks.propose.mockResolvedValue(proposal)
    await open()
    fireEvent.change(total(), { target: { value: '22' } })
    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))

    fireEvent.change(total(), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('radio', { name: texts.unitPercent }))

    expect(total()).toHaveValue('')
    expect(amountOf('Bremsbeläge')).toHaveValue('')
    expect(amountOf('Ölfilter')).toHaveValue('')
  })

  it('WHEN the unit is switched before the total could be converted THEN the field says it was cleared', async () => {
    await open()
    fireEvent.change(total(), { target: { value: '22' } })
    fireEvent.click(screen.getByRole('radio', { name: texts.unitPercent }))

    expect(total()).toHaveValue('')
    expect(screen.getByText(texts.discountCleared)).toBeVisible()
  })

  it('WHEN a too-high quantity is typed under a total and cleared THEN the line is back and the sent lines match the preview', async () => {
    mocks.propose.mockResolvedValue(proposal)
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    await open()
    fireEvent.change(total(), { target: { value: '22' } })
    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))
    const quantity = screen.getByRole('textbox', { name: 'Gutschriftenmenge für Bremsbeläge' })

    fireEvent.change(quantity, { target: { value: '5' } })
    expect(amountOf('Bremsbeläge')).toHaveValue('')
    fireEvent.change(quantity, { target: { value: '' } })

    await waitFor(() => expect(amountOf('Bremsbeläge')).toHaveValue('12,50'))
    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('22,00')
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload.lines).toEqual([
      { originalItemId: 'item-1', netAmount: '12.50' },
      { originalItemId: 'item-2', netAmount: '6.36' },
    ])
  })

  it('WHEN a quantity is returned and another line reduced THEN both are sent in one draft', async () => {
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    await open()
    fireEvent.change(screen.getByRole('textbox', { name: 'Gutschriftenmenge für Bremsbeläge' }), { target: { value: '1' } })
    fireEvent.change(amountOf('Ölfilter'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createDraft }))

    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload).toMatchObject({
      mode: 'PARTIAL',
      lines: [
        { originalItemId: 'item-1', quantity: '1' },
        { originalItemId: 'item-2', netAmount: '20.00' },
      ],
    })
  })

  it('WHEN the server refuses the total THEN the error shows at the field and Create names the fix', async () => {
    mocks.propose.mockRejectedValue(new Error('zu hoch'))
    await open()
    fireEvent.change(total(), { target: { value: '9999' } })

    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByRole('button', { name: deFinance.actions.createDraft })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.discountBlocked)
  })
})

describe('CreateCreditNoteDialog line cards on the phone (AUT-2953)', () => {
  const desktopWidth = window.innerWidth
  afterEach(() => {
    cleanup()
    window.innerWidth = desktopWidth
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  const phoneInvoice = {
    ...invoice,
    items: [{ id: 'item-1', description: 'Bremsbeläge', unit_price: '50.00', tax_rate: 20 }],
  } as unknown as Invoice

  async function openOnPhone(mode: string, remainingLines: unknown[]) {
    window.innerWidth = 390
    mocks.creditContext = { remainingLines }
    renderDialog(phoneInvoice)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: mode }))
  }

  const remaining = [{ originalItemId: 'item-1', remainingQuantity: '2', remainingNet: '100.00', remainingTax: '20.00', remainingGross: '120.00' }]

  it('WHEN partial credit is chosen THEN a card shows remaining, price, input and gross instead of a table', async () => {
    await openOnPhone(deFinance.creditNotes.createDialog.modePartial, remaining)

    const card = await screen.findByTestId('credit-line-card')
    expect(card).toHaveTextContent(/Rest 2 · .*50,00/)
    fireEvent.change(screen.getByRole('textbox', { name: /Bremsbeläge/ }), { target: { value: '1' } })
    expect(screen.getByTestId('credit-line-gross')).toHaveTextContent('60,00')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('WHEN too many units are typed THEN the card shows the error and no gross', async () => {
    await openOnPhone(deFinance.creditNotes.createDialog.modePartial, remaining)

    fireEvent.change(await screen.findByRole('textbox', { name: /Bremsbeläge/ }), { target: { value: '9' } })
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.getByTestId('credit-line-gross')).not.toHaveTextContent('€')
  })

  it('WHEN price reduction is chosen THEN the card shows the remaining net and the gross of the typed amount', async () => {
    await openOnPhone(deFinance.creditNotes.createDialog.modeAmount, remaining)

    fireEvent.change(await screen.findByRole('textbox', { name: 'Nachlass für Bremsbeläge' }), { target: { value: '20' } })
    expect(screen.getByTestId('credit-line-card')).toHaveTextContent(/Rest netto .*100,00/)
    expect(screen.getByTestId('credit-line-gross')).toHaveTextContent('24,00')
  })

  it('WHEN nothing has a quantity left THEN the empty state shows and no card', async () => {
    await openOnPhone(deFinance.creditNotes.createDialog.modePartial, [])

    expect(await screen.findByText(deFinance.creditNotes.createDialog.noPartialLines)).toBeVisible()
    expect(screen.queryByTestId('credit-line-card')).toBeNull()
  })

  it('WHEN a returned quantity is too high THEN the card shows one error tied to the quantity field', async () => {
    await openOnPhone(deFinance.creditNotes.createDialog.modeAmount, remaining)

    const quantity = await screen.findByRole('textbox', { name: 'Gutschriftenmenge für Bremsbeläge' })
    fireEvent.change(quantity, { target: { value: '9' } })

    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(quantity).toHaveAccessibleDescription(screen.getByRole('alert').textContent!)
    expect(screen.getByRole('textbox', { name: 'Nachlass für Bremsbeläge' })).not.toHaveAttribute('aria-invalid', 'true')
  })
})

describe('CreateCreditNoteDialog cause of a collective invoice (AUT-4541)', () => {
  const text = deFinance.creditNotes.createDialog
  const collective = {
    ...invoice,
    origin: 'COLLECTIVE_COUNTER',
    collective_deliveries: [
      { id: 'd-1', number: 'LS-2026-000001' },
      { id: 'd-2', number: 'LS-2026-000002' },
    ],
    items: [
      { id: 'item-1', delivery_id: 'd-1', description: 'Ölfilter', unit_price: '50.00', tax_rate: 20 },
      { id: 'item-2', delivery_id: 'd-2', description: 'Ölfilter', unit_price: '50.00', tax_rate: 20 },
    ],
  } as unknown as Invoice
  const remainingLines = ['item-1', 'item-2'].map((originalItemId) => ({
    originalItemId, remainingQuantity: '1', remainingNet: '50.00', remainingTax: '10.00', remainingGross: '60.00',
  }))

  afterEach(() => {
    cleanup()
    mocks.creditContext = undefined
    vi.clearAllMocks()
  })

  function open(forInvoice: Invoice = collective) {
    mocks.creditContext = { remainingLines }
    mocks.mutateAsync.mockResolvedValue({ id: 'cn-1' })
    renderDialog(forInvoice)
    fireEvent.change(screen.getByLabelText(deFinance.columns.reason), { target: { value: 'Falscher Empfänger' } })
  }
  const causeField = () => screen.getByRole('combobox', { name: text.cause.label })
  async function pick(field: HTMLElement, option: string) {
    fireEvent.click(field)
    fireEvent.click(await screen.findByRole('option', { name: option }))
  }
  const createButton = () => screen.getByRole('button', { name: deFinance.actions.createDraft })

  it('WHEN no cause is chosen THEN Create is disabled and says why', () => {
    open()

    expect(causeField()).toHaveAttribute('aria-required', 'true')
    expect(causeField()).toHaveTextContent(text.cause.placeholder)
    expect(createButton()).toBeDisabled()
    expect(createButton()).toHaveAccessibleDescription(text.cause.missing)
  })

  it('WHEN it is a billing error THEN the whole rest is credited and nothing else can be chosen', async () => {
    open()
    await pick(causeField(), text.cause.billingError)

    expect(screen.getByText(text.cause.effect)).toBeVisible()
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    expect(screen.getByTestId('credit-note-preview-gross')).toHaveTextContent('120,00')
    fireEvent.click(createButton())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload).toMatchObject({ mode: 'FULL', billingError: true })
  })

  it('WHEN a partial credit was chosen before the billing error THEN its lines are gone and the rest is credited', async () => {
    open()
    await pick(causeField(), text.cause.goods)
    await pick(screen.getAllByRole('combobox')[1], text.modePartial)
    expect(await screen.findAllByRole('textbox', { name: /Ölfilter/ })).toHaveLength(2)
    await pick(causeField(), text.cause.billingError)

    expect(screen.queryByRole('textbox', { name: /Ölfilter/ })).toBeNull()
    fireEvent.click(createButton())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    const { payload } = mocks.mutateAsync.mock.calls[0][0]
    expect(payload).toMatchObject({ mode: 'FULL', billingError: true })
    expect(payload.lines).toBeUndefined()
  })

  it('WHEN goods came back THEN each line names its delivery and the credit is no billing error', async () => {
    open()
    await pick(causeField(), text.cause.goods)
    await pick(screen.getAllByRole('combobox')[1], text.modePartial)
    fireEvent.change(await screen.findByRole('textbox', { name: /LS-2026-000002: Ölfilter/ }), { target: { value: '1' } })
    fireEvent.click(createButton())

    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload).toMatchObject({
      mode: 'PARTIAL', billingError: false, lines: [{ originalItemId: 'item-2', quantity: '1' }],
    })
  })

  it('WHEN the invoice is an ordinary one THEN no cause is asked for or sent', async () => {
    open({ ...collective, origin: null, collective_deliveries: undefined } as unknown as Invoice)

    expect(screen.queryByText(text.cause.label)).toBeNull()
    fireEvent.click(createButton())
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled())
    expect(mocks.mutateAsync.mock.calls[0][0].payload).not.toHaveProperty('billingError')
  })
})
