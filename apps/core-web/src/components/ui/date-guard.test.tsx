import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Customer } from '@/api/types'
import { RecordTransferDialog } from '@/components/finance/TransferPaymentDialogs'
import { PayoutCreditDialog } from '@/components/finance/CreditMovementDialogs'
import { WarrantyClaimDecisionDialog } from '@/features/workshop/warranty-claims/WarrantyClaimDecisionDialog'
import { PurchaseBillPaymentDialog } from '@/pages/purchase-bills/PurchaseBillPaymentDialog'
import { ChangeCustomerDialog } from '@/pages/vehicles/ChangeCustomerDialog'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { DateField } from './date-field'
import { guardDateSave, scheduleWhenDatesValid } from './date-guard'

registerGermanUiForTests()

const send = vi.hoisted(() => vi.fn())

vi.mock('@/api/useTransferPayments', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRecordTransferPayment: () => ({ mutateAsync: send, isPending: false }),
}))
vi.mock('@/api/useCreditMovements', () => ({
  usePayoutCredit: () => ({ mutate: send, isPending: false }),
  useOffsetCredit: () => ({ mutate: send, isPending: false }),
  useReverseCreditMovement: () => ({ mutate: send, isPending: false }),
  useCreditOffsetCandidates: () => ({ data: [], isLoading: false, isError: false }),
  useCreditPayoutOptions: () => ({ data: undefined }),
}))
vi.mock('@/api/usePurchaseInvoices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePayPurchaseInvoice: () => ({ mutateAsync: send, isPending: false }),
}))

vi.mock('@/components/sales/CustomerSearch', () => ({ CustomerSearch: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: (name) => name.startsWith(label) }), { target: { value } })

type Case = { name: string; dialog: ReactElement; fill?: () => void; button: string }

const cases: Case[] = [
  {
    name: 'transfer payment',
    dialog: <RecordTransferDialog invoiceId="inv-1" outstanding={100} open onOpenChange={vi.fn()} />,
    fill: () => {
      type(deFinance.settlement.transfer.amount, '10')
      type(deFinance.settlement.transfer.reference, 'Ref')
    },
    button: deFinance.settlement.transfer.submit,
  },
  {
    name: 'credit payout',
    dialog: <PayoutCreditDialog invoiceId="inv-1" credit={140} open onOpenChange={vi.fn()} />,
    fill: () => {
      type(deFinance.settlement.credit.reference, 'Ref')
      fireEvent.change(screen.getByLabelText(deFinance.settlement.credit.way, { exact: false }), {
        target: { value: 'BANK_TRANSFER' },
      })
    },
    button: deFinance.settlement.credit.payoutSubmit,
  },
  {
    name: 'warranty decision',
    dialog: (
      <WarrantyClaimDecisionDialog outcome="APPROVED" initialDecisionDate="" initialDecisionNote="" isSubmitting={false}
        claimType="GARANTIE" claimedAmount="250.00" initialApprovedAmount="" initialBearer=""
        onOpenChange={vi.fn()} onConfirm={send} />
    ),
    button: deWorkshop.warranty.decisionDialog.approve,
  },
  {
    name: 'change of owner',
    dialog: (
      <ChangeCustomerDialog open onOpenChange={vi.fn()} selected={{ id: 'c-1', last_name: 'Muster' } as Customer}
        onSelect={vi.fn()} onSave={send} validFrom="2026-01-01" onValidFromChange={vi.fn()} dateError={null} minDate={null} maxDate="2030-01-01"
        unchanged={false} pending={false} currentOwner="Alt" />
    ),
    button: deVehicles.detail.changeCustomerDialog.save,
  },
  {
    name: 'purchase bill payment (noValidate form)',
    dialog: <PurchaseBillPaymentDialog open onOpenChange={vi.fn()} invoiceId="bill-1" openAmount={100} />,
    button: deFinance.purchaseBills.payment.save,
  },
]

describe('an invalid date sends nothing (AUT-3256)', () => {
  it.each(cases)('$name', async ({ dialog, fill, button }) => {
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>{dialog}</QueryClientProvider>
      </MemoryRouter>,
    )
    fill?.()
    const date = document.querySelector<HTMLInputElement>('input[data-date-field]')!

    fireEvent.change(date, { target: { value: '31.11.2026' } })
    fireEvent.blur(date)
    fireEvent.click(screen.getByRole('button', { name: button }))

    expect(send).not.toHaveBeenCalled()
    expect(date).toHaveValue('31.11.2026')
    expect(date).toHaveFocus()

    fireEvent.change(date, { target: { value: '02.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: button }))

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  })

  it('lets an out-of-range date through: the screen gets it and names the range problem itself', () => {
    render(<DateField aria-label="Von" value="2026-01-01" maxDate="2026-01-31" onChange={() => undefined} />)
    fireEvent.change(screen.getByLabelText('Von'), { target: { value: '02.02.2026' } })

    guardDateSave(send)()

    expect(send).toHaveBeenCalledTimes(1)
  })

  // The command palette and popovers carry role="dialog" and are still open when their action runs.
  it.each(['command palette over the page', 'popover over the page'])('holds a save with a %s open', (name) => {
    render(
      <>
        <input data-date-field aria-label="Von" />
        <div role="dialog" aria-label={name}><input aria-label="Suche" /></div>
      </>,
    )
    ;screen.getByLabelText('Von').setAttribute('data-date-unread', '')

    guardDateSave(send)()

    expect(send).not.toHaveBeenCalled()
  })

  it('holds the save of a form dialog with a popover open on top of it', () => {
    render(
      <>
        <div role="dialog" aria-label="Formular"><input data-date-field aria-label="Von" /></div>
        <div role="dialog" aria-label="Hinweis">Text</div>
      </>,
    )
    ;screen.getByLabelText('Von').setAttribute('data-date-unread', '')

    guardDateSave(send)()

    expect(send).not.toHaveBeenCalled()
  })

  it('makes an autosave wait until the date text is valid again', () => {
    vi.useFakeTimers()
    render(<input data-date-field aria-label="Von" />)
    const date = screen.getByLabelText('Von') as HTMLInputElement
    date.setAttribute('data-date-unread', '')
    scheduleWhenDatesValid(send, 500)

    vi.advanceTimersByTime(2000)
    expect(send).not.toHaveBeenCalled()

    date.removeAttribute('data-date-unread')
    vi.advanceTimersByTime(500)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
