import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorBankCard } from './VendorBankCard'
import { VendorSaveBar } from './VendorSaveBar'
import { VendorContactDetails } from './vendor-contact-details'
import { diffVendorFields } from './vendor-concurrent-edit'
import type { VendorContactsSave } from './vendor-contacts-draft'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const bank = deFinance.vendors.detail.bank
const address = deFinance.vendors.detail.address
const saveBar = deFinance.vendors.detail.saveBar
const contacts = deFinance.vendors.detail.contacts
const conflict = deFinance.vendors.detail.conflict
const OLD_IBAN = 'AT611904300234573201'
const NEW_IBAN = 'DE89370400440532013000'

const vendor = { id: 'vendor-1', name: 'Lieferant', iban: OLD_IBAN, bic: null, address_city: 'Wien', contacts: [] } as unknown as Vendor

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

const conflictBody = (fields: string) => ({ statusCode: 409, code: 'VENDOR_CHANGED_CONFLICT', fields, changedBy: 'buchhaltung@example.test' })

let puts: Array<Record<string, unknown>>
let stored: Vendor

/** The first PUT answers 409 and `theirs` is what the server holds; later PUTs succeed. */
function serveConflict(fields: string, theirs: Partial<Vendor>) {
  stored = { ...vendor, ...theirs }
  vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
    if (init?.method === 'PUT') {
      puts.push(JSON.parse(String(init.body)))
      return Promise.resolve(puts.length === 1 ? json(409, conflictBody(fields)) : json(200, stored))
    }
    return Promise.resolve(json(200, /bank-history$|duplicates$/.test(String(input)) ? [] : stored))
  })
}

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <VendorSaveBar>{ui}</VendorSaveBar>
      </QueryClientProvider>,
    ),
  }
}

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
/** A new IBAN needs a phone confirmation before it can be saved (AUT-3702). */
const fillIban = (value: string) => {
  fill(bank.iban, value)
  fill(`${bank.confirmName} *`, 'Frau Huber')
  fill(`${bank.confirmDate} *`, '15.01.2020')
}

beforeEach(() => {
  puts = []
  stored = vendor
})

afterEach(() => vi.clearAllMocks())

describe('changed fields only (AUT-3701)', () => {
  it('lists only the changed fields with their former values', () => {
    expect(diffVendorFields({ a: '1', b: '3' }, { a: '1', b: '2' })).toEqual({ data: { b: '3' }, expected: { b: '2' }, isEmpty: false })
    expect(diffVendorFields({ a: '1' }, { a: '1' }).isEmpty).toBe(true)
  })

  it('WHEN only the BIC is changed THEN no IBAN is sent', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((_input, init) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(String(init.body)))
      return Promise.resolve(json(200, init?.method === 'PUT' ? vendor : []))
    })
    renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    fill(bank.bic, 'BKAUATWW')
    press(saveBar.save)

    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toEqual({ bic: 'BKAUATWW', expected: { bic: '' } })
  })

  it('WHEN nothing is changed THEN nothing is sent', () => {
    renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    expect(screen.queryByRole('button', { name: saveBar.save })).not.toBeInTheDocument()
    fireEvent.submit(screen.getByTestId('vendor-bank-form'))

    expect(toast.info).toHaveBeenCalledWith(conflict.noChanges)
    expect(vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)
  })

  it('WHEN the same bank field changed meanwhile THEN the input stays, the new value and the actor show, and saving again is based on it', async () => {
    serveConflict('iban', { iban: NEW_IBAN })
    renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    fillIban('GB82 WEST 1234 5698 7654 32')
    press(saveBar.save)

    const notice = await screen.findByTestId('vendor-conflict')
    expect(notice).toHaveTextContent('buchhaltung@example.test')
    expect(notice).toHaveTextContent('DE89 3704 0044 0532 0130 00')
    expect(screen.getByLabelText(bank.iban)).toHaveValue('GB82 WEST 1234 5698 7654 32')
    expect(toast.error).not.toHaveBeenCalled()

    press(saveBar.save)
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1]).toMatchObject({ expected: { iban: NEW_IBAN } })
  })

  it('WHEN the same address field changed meanwhile THEN the input stays and the new value shows', async () => {
    serveConflict('addressCity', { address_city: 'Graz' })
    renderWithClient(<VendorAddressCard vendor={vendor} canEdit />)
    fill(address.city, 'Linz')
    press(saveBar.save)

    expect(await screen.findByTestId('vendor-conflict')).toHaveTextContent('Graz')
    expect(screen.getByLabelText(address.city)).toHaveValue('Linz')
    expect(puts[0]).toEqual({ addressCity: 'Linz', expected: { addressCity: 'Wien' } })
  })

  it('WHEN a contact was added meanwhile THEN the dialog stays open with both and the next save sends both', async () => {
    serveConflict('contacts', { contacts: [{ name: 'Theirs', role: null, phone: null, email: null }] })
    const onSave = vi.fn(async (payload: VendorContactsSave) => {
      puts.push(payload)
      if (puts.length === 1) throw { status: 409, data: conflictBody('contacts') }
    })
    renderWithClient(<VendorContactDetails vendor={vendor} canEdit onSave={onSave} />)
    press(contacts.edit)
    press(contacts.add)
    fill(contacts.name, 'Mine')
    press(deFinance.actions.save)

    expect(await screen.findByTestId('vendor-conflict')).toHaveTextContent(conflict.mergedHint)
    expect(screen.getAllByLabelText(contacts.name).map((input) => (input as HTMLInputElement).value)).toEqual(['Theirs', 'Mine'])

    press(deFinance.actions.save)
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    expect(onSave.mock.calls[1][0].contacts?.map((row) => row.name)).toEqual(['Theirs', 'Mine'])
    expect(onSave.mock.calls[1][0].expected.contacts?.map((row) => row.name)).toEqual(['Theirs'])
  })

  it('WHEN the notice closes in a browser whose scrollIntoView returns a Promise THEN nothing crashes', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as unknown as Element['scrollIntoView']
    serveConflict('iban', { iban: NEW_IBAN })
    const view = renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    fillIban('GB82 WEST 1234 5698 7654 32')
    press(saveBar.save)
    await screen.findByTestId('vendor-conflict')

    press(saveBar.save)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(bank.saved))
    expect(screen.queryByTestId('vendor-conflict')).toBeNull()
    expect(() => view.unmount()).not.toThrow()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('WHEN the new values cannot be loaded THEN the notice says so instead of showing them as empty', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
      if (init?.method === 'PUT') return Promise.resolve(json(409, conflictBody('iban')))
      return Promise.resolve(String(input).endsWith('bank-history') ? json(200, []) : json(500, {}))
    })
    renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    fillIban('GB82 WEST 1234 5698 7654 32')
    press(saveBar.save)

    const notice = await screen.findByTestId('vendor-conflict')
    expect(notice).toHaveTextContent(conflict.loadFailed)
    expect(notice).not.toHaveTextContent(conflict.empty)
    expect(screen.getByLabelText(bank.iban)).toHaveValue('GB82 WEST 1234 5698 7654 32')
  })

  it('WHEN only the e-mail conflicts in the contacts dialog THEN it does not claim a merge', async () => {
    serveConflict('email', { email: 'theirs@example.test' })
    const onSave = vi.fn(async () => {
      throw { status: 409, data: conflictBody('email') }
    })
    renderWithClient(<VendorContactDetails vendor={vendor} canEdit onSave={onSave} />)
    press(contacts.edit)
    fill(contacts.email, 'mine@example.test')
    press(deFinance.actions.save)

    const notice = await screen.findByTestId('vendor-conflict')
    expect(notice).toHaveTextContent(conflict.resaveHint)
    expect(notice).not.toHaveTextContent(conflict.mergedHint)
  })

  it('WHEN the server value changes while another field is edited THEN the untouched field follows and the input stays', () => {
    const view = renderWithClient(<VendorBankCard vendor={vendor} canEdit />)
    fill(bank.bic, 'BKAUATWW')
    view.rerender(
      <QueryClientProvider client={view.client}>
        <VendorSaveBar>
          <VendorBankCard vendor={{ ...vendor, iban: NEW_IBAN }} canEdit />
        </VendorSaveBar>
      </QueryClientProvider>,
    )

    expect(screen.getByLabelText(bank.iban)).toHaveValue('DE89 3704 0044 0532 0130 00')
    expect(screen.getByLabelText(bank.bic)).toHaveValue('BKAUATWW')
  })
})
