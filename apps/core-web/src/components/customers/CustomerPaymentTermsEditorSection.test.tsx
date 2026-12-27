import { accessForRole } from '@/access/test-access'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerPaymentTermsEditorSection } from './CustomerPaymentTermsEditorSection'
import * as customersApi from '@/api/customers'
import { toast } from 'sonner'
import { createHttpError } from '@/lib/error-utils'
import { deCustomers } from '@/test/de-customers'
import errorsDe from '../../../../../locales/de/errors.json' with { type: 'json' }

const session = vi.hoisted(() => ({ role: 'ADMIN' as 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'DEMO' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/api/customers')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const T = deCustomers.dialog.paymentTerms

describe('CustomerPaymentTermsEditorSection (detail page)', () => {
  const update = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ADMIN'
    update.mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useUpdateCustomerPaymentTerms).mockReturnValue({
      mutateAsync: update,
      isPending: false,
    } as unknown as ReturnType<typeof customersApi.useUpdateCustomerPaymentTerms>)
  })

  afterEach(() => cleanup())

  it('shows the stored terms and saves changed values', async () => {
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={30} text="Netto 30" />)
    expect((screen.getByLabelText(T.days) as HTMLInputElement).value).toBe('30')

    fireEvent.change(screen.getByLabelText(T.days), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText(T.text), { target: { value: 'Netto 14' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'cust-1',
        data: { payment_terms_days: 14, payment_terms_text: 'Netto 14', payment_mode: 'ON_ACCOUNT', credit_limit: null, parts_discount_percent: null },
        seen: expect.any(Object),
      }),
    )
  })

  it('clears the terms with null when emptied', async () => {
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={30} text="Netto 30" />)
    fireEvent.change(screen.getByLabelText(T.days), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(T.text), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'cust-1',
        data: { payment_terms_days: null, payment_terms_text: null, payment_mode: 'ON_ACCOUNT', credit_limit: null, parts_discount_percent: null },
        seen: expect.any(Object),
      }),
    )
  })

  it.each([
    ['-1', T.errors.range.replace('{{max}}', '365')],
    ['2.5', T.errors.integer],
  ])('refuses %s with a field error and sends nothing', async (value, message) => {
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} />)
    fireEvent.change(screen.getByLabelText(T.days), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    expect(await screen.findByText(message)).toBeTruthy()
    expect(update).not.toHaveBeenCalled()
  })

  it('saves "sofort" although the hidden days are wrong, and keeps the stored days (AUT-4520)', async () => {
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={30} text={null} mode="IMMEDIATE" />)
    fireEvent.click(screen.getByRole('button', { name: T.save }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))

    cleanup()
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={400} text={null} mode="IMMEDIATE" />)
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(update).toHaveBeenLastCalledWith({
      id: 'cust-1',
      data: { payment_terms_days: 400, payment_terms_text: null, payment_mode: 'IMMEDIATE', credit_limit: null, parts_discount_percent: null },
      seen: expect.any(Object),
    })
  })

  it.each(['OWNER', 'ACCOUNTING'] as const)('lets %s save through the payment-terms route', async (role) => {
    session.role = role
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} />)
    fireEvent.change(screen.getByLabelText(T.days), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ id: 'cust-1', data: { payment_terms_days: 30, payment_terms_text: null, payment_mode: 'ON_ACCOUNT', credit_limit: null, parts_discount_percent: null }, seen: expect.any(Object) }),
    )
  })

  it('shows the German reason for a refused save and keeps the input', async () => {
    update.mockRejectedValue(createHttpError('Access denied.', 403, { code: 'CUSTOMER_PAYMENT_TERMS_FORBIDDEN' }))
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={14} text={null} />)
    fireEvent.change(screen.getByLabelText(T.days), { target: { value: '90' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.CUSTOMER_PAYMENT_TERMS_FORBIDDEN))
    expect((screen.getByLabelText(T.days) as HTMLInputElement).value).toBe('90')
  })

  it('shows SALES how the customer pays and the limit, without any control (AUT-4520)', () => {
    session.role = 'SALES'
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} mode="IMMEDIATE" creditLimit="1500.00" />)

    expect(screen.getByText(T.mode.IMMEDIATE)).toBeTruthy()
    expect(screen.getByText(/1\.500,00|1,500\.00/)).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it.each(['SALES', 'DEMO'] as const)('shows %s the values without any way to change them', (role) => {
    session.role = role
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={30} text="Netto 30" />)

    expect(screen.getByText('30')).toBeTruthy()
    expect(screen.getByText('Netto 30')).toBeTruthy()
    expect(screen.getByRole('button', { name: T.readOnlyHintLabel })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.queryByRole('button', { name: T.save })).toBeNull()
  })

  it('shows SALES the company default for a customer without own terms', () => {
    session.role = 'SALES'
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} />)

    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual([T.mode.ON_ACCOUNT, T.daysPlaceholder, T.noLimit, '—', '—'])
  })

  it('saves the parts discount with a decimal comma and refuses more than 100', async () => {
    session.role = 'ADMIN'
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} partsDiscount="15" />)
    const input = screen.getByLabelText(T.partsDiscount)

    fireEvent.change(input, { target: { value: '101' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))
    expect(screen.getByRole('alert').textContent).toBe(T.errors.percent)
    expect(update).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '12,5' } })
    fireEvent.click(screen.getByRole('button', { name: T.save }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ parts_discount_percent: 12.5 }) }),
      ),
    )
  })

  it('shows SALES the parts discount without an input', () => {
    session.role = 'SALES'
    render(<CustomerPaymentTermsEditorSection customerId="cust-1" days={null} text={null} partsDiscount="15" />)

    expect(screen.getByText('15 %')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
