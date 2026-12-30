import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Customer } from '@/api/types'
import * as financingApi from '@/api/vehicle-sale-financing'
import type { VehicleSaleFinancing } from '@/api/vehicle-sale-financing'
import type { VehicleSale } from '@/api/vehicle-stock'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { formattedCurrencyPattern } from '@/test/format-assertions'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { VehicleSaleFinancingSection } from './VehicleSaleFinancingSection'

const session = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/api/vehicle-sale-financing')
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ value, onChange }: { value?: Customer | null; onChange: (customer: unknown) => void }) => (
    <div>
      <span>{value?.company_name || value?.last_name || 'none'}</span>
      <button type="button" onClick={() => onChange({ id: 'company-1', type: 'COMPANY', first_name: 'Demo', last_name: 'Leasing', company_name: 'Demo Leasing GmbH' })}>
        pick company
      </button>
    </div>
  ),
}))
vi.mock('@/components/finance/TransferPaymentDialogs', () => ({
  RecordTransferDialog: ({ outstanding, fromFinancer }: { outstanding?: number; fromFinancer?: boolean }) => (
    <div data-testid="bank-payment">{`${outstanding} ${fromFinancer ? 'from bank' : ''}`}</div>
  ),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const de = deVehicleStock.sale.financing
const save = vi.fn()
const beforeSave = vi.fn()
const onSaved = vi.fn()

const buyer = { id: 'buyer-1', type: 'PRIVATE', first_name: 'Demo', last_name: 'Buyer', company_name: null } as unknown as Customer

const loan: VehicleSaleFinancing = {
  kind: 'LOAN',
  state: 'APPROVED',
  bank_name: 'Demo Autobank',
  financed_amount: '20000',
  driver_customer_id: null,
  driver: null,
  contract_number: 'KR-4711',
  approval_valid_until: null,
  contract_ends_on: null,
  planned_handover_on: null,
  customer_open: '5000.00',
  bank_open: '20000.00',
  approval_expires_before_handover: false,
}

function sale(financing: VehicleSaleFinancing | null, status = 'DRAFT'): VehicleSale {
  return {
    id: 'sale-1',
    status,
    financing,
    invoice: status === 'INVOICED' ? { id: 'invoice-1' } : undefined,
  } as unknown as VehicleSale
}

function renderSection(value: VehicleSale | undefined) {
  return render(
    <>
      <VehicleSaleFinancingSection sale={value} buyer={buyer} price={25000} beforeSave={beforeSave} onSaved={onSaved} />
      <EntityActionConfirmHost />
    </>,
  )
}

const button = (name: string) => screen.getByRole('button', { name })
const query = (name: string) => screen.queryByRole('button', { name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  vi.clearAllMocks()
  session.role = 'ADMIN'
  beforeSave.mockResolvedValue(undefined)
  save.mockResolvedValue({})
  vi.mocked(financingApi.useSaveVehicleSaleFinancing).mockReturnValue({
    mutateAsync: save,
    isPending: false,
  } as unknown as ReturnType<typeof financingApi.useSaveVehicleSaleFinancing>)
})

afterEach(cleanup)

describe('VehicleSaleFinancingSection', () => {
  it('asks nothing of a sale paid with own money', () => {
    renderSection(sale(null))

    expect(screen.getByTestId('vehicle-sale-financing')).toHaveTextContent(de.ownMoney)
    expect(button(de.edit)).toBeEnabled()
    expect(query(de.customerPays)).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows nothing for a new or a cancelled sale', () => {
    renderSection(undefined)
    renderSection(sale(null, 'CANCELLED'))

    expect(screen.queryByTestId('vehicle-sale-financing')).toBeNull()
  })

  it('says which amount is missing instead of a rest while the trade-in loan is unknown (AUT-4791)', () => {
    renderSection(sale({ ...loan, customer_open: null, bank_open: null }))

    const open = screen.getByTestId('vehicle-sale-financing-open')
    expect(open).toHaveTextContent(de.openUnknown)
    expect(open.textContent).not.toMatch(/\d/)
  })

  it('keeps the bank payment on an invoiced sale while the customer rest is unknown (AUT-4791)', () => {
    renderSection(sale({ ...loan, customer_open: null, bank_open: '20000.00' }, 'INVOICED'))

    expect(screen.getByTestId('vehicle-sale-financing-open')).toHaveTextContent(de.openUnknown)
    fireEvent.click(button(de.recordBankPayment))
    expect(screen.getByTestId('bank-payment')).toHaveTextContent('20000 from bank')
  })

  it('shows accounting no way to change it, and nothing for own money', () => {
    session.role = 'ACCOUNTING'
    renderSection(sale(null))

    expect(screen.queryByTestId('vehicle-sale-financing')).toBeNull()
  })

  it('saves a loan once bank and amount are filled, after the pending sale change', async () => {
    renderSection(sale(null))
    fireEvent.click(button(de.edit))
    const submit = button(de.save)
    expect(submit).toHaveAccessibleDescription(de.blocked.bank)

    type(de.bank, 'Demo Autobank')
    expect(submit).toHaveAccessibleDescription(de.blocked.amount)
    type(de.amount, '30000')
    expect(submit).toHaveAccessibleDescription(de.blocked.amountTooHigh)
    type(de.amount, '20000')
    await act(async () => {
      fireEvent.click(submit)
    })

    expect(beforeSave).toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'LOAN', state: 'REQUESTED', bank_name: 'Demo Autobank', financed_amount: 20000 }),
    )
    expect(onSaved).toHaveBeenCalled()
  })

  it('keeps the dialog open when the server refuses', async () => {
    save.mockRejectedValue(new Error('refused'))
    renderSection(sale(loan))
    fireEvent.click(button(de.change))

    await act(async () => {
      fireEvent.click(button(de.save))
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('shows who owes what on a loan and records the payment of the bank', () => {
    renderSection(sale(loan, 'INVOICED'))

    const open = screen.getByTestId('vehicle-sale-financing-open')
    expect(open).toHaveTextContent(formattedCurrencyPattern(5000))
    expect(open).toHaveTextContent(formattedCurrencyPattern(20000))

    fireEvent.click(button(de.recordBankPayment))
    expect(screen.getByTestId('bank-payment')).toHaveTextContent('20000 from bank')
  })

  it('offers another bank or the customer after a refusal, without typing the sale again', async () => {
    renderSection(sale({ ...loan, state: 'REFUSED', bank_open: '0.00', customer_open: '25000.00' }, 'INVOICED'))
    expect(screen.getByTestId('vehicle-sale-financing-refused')).toHaveTextContent(de.refused)

    fireEvent.click(button(de.otherBank))
    expect(screen.getByLabelText(de.bank)).toHaveValue('')
    expect(screen.getByLabelText(de.amount)).toHaveDisplayValue(/20\.000/)
    fireEvent.click(button(de.back))

    fireEvent.click(button(de.customerPays))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: de.customerPays }))
    })
    expect(save).toHaveBeenCalledWith(null)
    expect(onSaved).toHaveBeenCalled()
  })

  it('warns when the approval ends before the planned handover', () => {
    renderSection(sale({ ...loan, approval_expires_before_handover: true }))

    expect(screen.getByTestId('vehicle-sale-financing-expiry')).toHaveTextContent(de.expiresBeforeHandover)
  })

  it('starts leasing with the buyer as driver and needs a company', async () => {
    renderSection(sale({ ...loan, kind: 'LEASING', bank_name: null, financed_amount: null, driver_customer_id: 'buyer-1', driver: buyer as never, bank_open: '0.00' }))

    expect(screen.getByTestId('vehicle-sale-financing')).toHaveTextContent('Demo Buyer')
    fireEvent.click(button(de.change))
    // The buyer of an existing leasing sale is the company.
    expect(button(de.save)).toHaveAccessibleDescription(de.blocked.sameParty)
    fireEvent.click(screen.getAllByRole('button', { name: 'pick company' })[0])
    await act(async () => {
      fireEvent.click(button(de.save))
    })

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'LEASING', leasing_company_id: 'company-1', driver_customer_id: 'buyer-1' }),
    )
  })
})
