import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { VendorDialog } from './VendorDialog'
import type { VendorCreateRequest } from './useVendorPendingCreate'

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const dialog = deFinance.vendors.dialog
const detail = deFinance.vendors.detail
const onCreate = vi.fn<(input: VendorCreateRequest) => void>()

beforeEach(() => {
  roleMock.role = 'ADMIN'
  onCreate.mockReset()
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: [], meta: {} }) } as Response)
})

function renderDialog(draft?: { payload: VendorCreateRequest; error: unknown; message: string }) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VendorDialog open onOpenChange={() => {}} onCreate={onCreate} draft={draft} />
    </QueryClientProvider>,
  )
}

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const more = () => screen.getByRole('button', { name: dialog.moreDetails })
const save = () => fireEvent.click(screen.getByRole('button', { name: dialog.saveVendor }))

const LETTERHEAD = () => [
  deFinance.columns.name,
  detail.address.street,
  detail.address.zip,
  detail.address.city,
  detail.address.country,
  detail.contacts.phone,
  deFinance.columns.email,
  detail.address.vatId,
  detail.bank.iban,
  dialog.ownCustomerNumber,
  detail.paymentTerms.netDays,
  detail.paymentTerms.skontoDays,
  detail.paymentTerms.skontoPercent,
  dialog.accountNumber,
]

describe('VendorDialog more details (AUT-3710)', () => {
  it('WHEN only the name is entered THEN nothing else is asked for or sent', () => {
    renderDialog()
    expect(more()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText(detail.address.street)).not.toBeInTheDocument()
    fill(deFinance.columns.name, 'Bosch')
    save()

    expect(onCreate).toHaveBeenCalledWith({ name: 'Bosch', email: null, account_number: null, brandIds: [], details: {} })
  })

  it('WHEN the section is open THEN the fields follow the letterhead order', () => {
    renderDialog()
    fireEvent.click(more())

    // Tab follows the document order of the inputs.
    const inDocumentOrder = Array.from(document.querySelectorAll('form input'), (input) => input.id)
    expect(inDocumentOrder.slice(0, LETTERHEAD().length)).toEqual(LETTERHEAD().map((label) => screen.getByLabelText(label).id))
  })

  it('WHEN all paper data is entered THEN one save sends it all', () => {
    renderDialog()
    fireEvent.click(more())
    const values = ['Bosch', ' Ring 1 ', '1010', 'Wien', 'at', '+43 1 234567', 'a@b.at', 'atu 1234 5678', 'AT61 1904 3002 3457 3201', 'K-77', '30', '10', '2,5', '70001']
    LETTERHEAD().forEach((label, index) => fill(label, values[index]))
    save()

    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate.mock.calls[0][0].details).toEqual({
      addressStreet: 'Ring 1',
      addressZip: '1010',
      addressCity: 'Wien',
      addressCountry: 'AT',
      vatId: 'ATU12345678',
      phone: '+43 1 234567',
      ownCustomerNumber: 'K-77',
      iban: 'AT611904300234573201',
      paymentTermDays: 30,
      skontoDays: 10,
      skontoPercent: 2.5,
    })
  })

  it('WHEN entries are wrong THEN each error stands at its field, the first gets the focus and nothing is sent', async () => {
    renderDialog()
    fireEvent.click(more())
    fill(deFinance.columns.name, 'Bosch')
    fill(detail.address.country, '4x')
    fill(detail.bank.iban, 'AT611904300234573202')
    fill(detail.paymentTerms.skontoDays, '10')
    fireEvent.click(more())
    save()

    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByLabelText(detail.address.country)).toHaveAccessibleDescription(deErrors.codes.VENDOR_COUNTRY_INVALID)
    expect(screen.getByLabelText(detail.bank.iban)).toHaveAccessibleDescription(deErrors.codes.VENDOR_IBAN_INVALID)
    expect(screen.getByLabelText(detail.paymentTerms.skontoPercent)).toHaveAccessibleDescription(detail.paymentTerms.errors.skontoPair)
    await waitFor(() => expect(screen.getByLabelText(detail.address.country)).toHaveFocus())
  })

  it('WHEN the role may not manage bank details THEN no IBAN is asked for', () => {
    roleMock.role = 'SALES'
    renderDialog()
    fireEvent.click(more())

    expect(screen.getByLabelText(detail.address.vatId)).toBeInTheDocument()
    expect(screen.queryByLabelText(detail.bank.iban)).not.toBeInTheDocument()
  })

  it.each([
    ['VAT ID', { code: 'VENDOR_VAT_ID_INVALID' }, () => detail.address.vatId, deErrors.codes.VENDOR_VAT_ID_INVALID],
    ['phone', { code: 'VALIDATION_FAILED', field_issues: [{ field: 'phone', code: 'invalid_format' }] }, () => detail.contacts.phone, dialog.errors.phoneInvalid],
    ['e-mail', { code: 'VALIDATION_FAILED', field_issues: [{ field: 'email', code: 'invalid_format' }] }, () => deFinance.columns.email, detail.emailInvalid],
    ['payment term', { code: 'VALIDATION_FAILED', field_issues: [{ field: 'paymentTermDays', code: 'max' }] }, () => detail.paymentTerms.netDays, detail.paymentTerms.errors.number],
    ['Skonto days', { code: 'VALIDATION_FAILED', field_issues: [{ field: 'skontoDays', code: 'max' }] }, () => detail.paymentTerms.skontoDays, detail.paymentTerms.errors.number],
    ['Skonto percent', { code: 'VALIDATION_FAILED', field_issues: [{ field: 'skontoPercent', code: 'invalid' }] }, () => detail.paymentTerms.skontoPercent, detail.paymentTerms.errors.percent],
  ])('WHEN the server refused the %s and the create is edited again THEN the entries and the error are at the field', (_name, data, label, text) => {
    renderDialog({
      payload: { name: 'Bosch', email: 'a@b.at', account_number: null, brandIds: [], details: { addressCity: 'Wien', skontoPercent: 2 } },
      error: { status: 400, data: { statusCode: 400, ...data } },
      message: 'refused',
    })

    expect(screen.getByLabelText(label())).toHaveAccessibleDescription(text)
    expect(screen.getByLabelText(detail.address.city)).toHaveValue('Wien')
    expect(screen.getByLabelText(detail.paymentTerms.skontoPercent)).toHaveValue('2')
    expect(screen.queryByTestId('vendor-create-refused')).not.toBeInTheDocument()
  })

  it('has English texts for the new controls', () => {
    expect(enFinance.vendors.dialog.moreDetails).toBe('More details')
    expect(enFinance.vendors.detail.saveBar.save).toBe('Save')
  })
})
