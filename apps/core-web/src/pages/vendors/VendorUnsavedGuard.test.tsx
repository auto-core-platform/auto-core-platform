import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Link, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import { guardedNavigation } from '@/lib/navigation-guard'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorBankCard } from './VendorBankCard'
import { VendorContactDetails } from './vendor-contact-details'
import { VendorPaymentTermsCard } from './VendorPaymentTermsCard'
import { VendorSaveBar } from './VendorSaveBar'
import { VendorUnsavedGuard } from './VendorUnsavedGuard'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const unsaved = deFinance.vendors.detail.unsaved
const address = deFinance.vendors.detail.address
const bank = deFinance.vendors.detail.bank
const terms = deFinance.vendors.detail.paymentTerms
const contacts = deFinance.vendors.detail.contacts
const vendor = { id: 'vendor-1', name: 'Stahlgruber', payment_term_days: 14, contacts: [] } as unknown as Vendor

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response
const puts = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'PUT')

function renderPage(current: Vendor = vendor) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/vendors/vendor-1']}>
        <Routes>
          <Route
            path='/vendors/:id'
            element={
              <VendorUnsavedGuard>
                <VendorSaveBar>
                  <Link to='/elsewhere'>sidebar</Link>
                  <VendorContactDetails vendor={current} canEdit onSave={async (data) => void (await fetchWithAuth('/contacts', { method: 'PUT', body: JSON.stringify(data) }))} />
                  <VendorAddressCard vendor={current} canEdit />
                  <VendorBankCard vendor={current} canEdit />
                  <VendorPaymentTermsCard vendor={current} canEdit />
                </VendorSaveBar>
              </VendorUnsavedGuard>
            }
          />
          <Route path='/elsewhere' element={<p>left the page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const leave = () => fireEvent.click(screen.getByRole('link', { name: 'sidebar' }))
const press = (name: string) => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }))
const left = () => screen.queryByText('left the page')

function reloadIsHeld() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => json(200, init?.method === 'PUT' ? vendor : []))
})

afterEach(() => {
  vi.clearAllMocks()
})

const CARDS = [
  { card: 'address', title: address.title, label: address.street, value: 'Ring 1' },
  { card: 'bank', title: bank.title, label: bank.iban, value: 'AT611904300234573201' },
  { card: 'payment terms', title: terms.title, label: terms.netDays, value: '30' },
]

describe('vendor page unsaved input (AUT-3709)', () => {
  it.each(CARDS)('WHEN the $card card is changed and a link is used THEN it is marked and the dialog asks; Zurück keeps the input', ({ title, label, value }) => {
    renderPage()
    expect(screen.queryByText(unsaved.badge)).not.toBeInTheDocument()

    fill(label, value)
    expect(screen.getAllByText(unsaved.badge)).toHaveLength(1)
    expect(reloadIsHeld()).toBe(true)
    leave()

    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(unsaved.title)
    expect(dialog).toHaveTextContent(title)
    press(unsaved.back)
    expect(left()).not.toBeInTheDocument()
    expect(screen.getByLabelText(label)).toHaveValue(value)
  })

  it.each(CARDS)('WHEN Speichern is chosen for the $card card THEN it is saved and the page is left', async ({ label, value }) => {
    renderPage()
    fill(label, value)
    leave()
    press(unsaved.save)

    await waitFor(() => expect(left()).toBeInTheDocument())
    expect(puts()).toHaveLength(1)
  })

  it('WHEN Verwerfen is chosen THEN the page is left without a save', () => {
    renderPage()
    fill(address.street, 'Ring 1')
    leave()
    press(unsaved.discard)

    expect(left()).toBeInTheDocument()
    expect(puts()).toHaveLength(0)
  })

  it('WHEN two cards are changed and Speichern is chosen THEN both are saved', async () => {
    renderPage()
    fill(address.street, 'Ring 1')
    fill(terms.netDays, '30')
    leave()
    expect(screen.getByRole('alertdialog')).toHaveTextContent(`${address.title}, ${terms.title}`)
    press(unsaved.save)

    await waitFor(() => expect(left()).toBeInTheDocument())
    expect(puts()).toHaveLength(2)
  })

  it('WHEN Strg+K navigates with a changed card THEN the dialog asks before it runs', () => {
    renderPage()
    fill(address.city, 'Wien')
    const proceed = vi.fn()
    act(() => guardedNavigation(proceed))

    expect(screen.getByRole('alertdialog')).toHaveTextContent(unsaved.title)
    expect(proceed).not.toHaveBeenCalled()
    press(unsaved.discard)
    expect(proceed).toHaveBeenCalledTimes(1)
  })

  it('WHEN the save fails THEN the page stays with the input and the error is shown', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method === 'PUT' ? json(500, { statusCode: 500, message: 'boom' }) : json(200, []),
    )
    renderPage()
    fill(address.street, 'Ring 1')
    leave()
    press(unsaved.save)

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(toast.error).toHaveBeenCalled()
    expect(left()).not.toBeInTheDocument()
    expect(screen.getByLabelText(address.street)).toHaveValue('Ring 1')
  })

  it.each([
    { reason: 'an invalid IBAN', current: vendor, value: 'AT00' },
    { reason: 'a missing phone confirmation', current: { ...vendor, iban: 'AT611904300234573201' }, value: 'DE89370400440532013000' },
  ])('WHEN Speichern meets $reason THEN nothing is sent and the page stays', async ({ current, value }) => {
    renderPage(current as Vendor)
    fill(bank.iban, value)
    leave()
    press(unsaved.save)

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(left()).not.toBeInTheDocument()
    expect(puts()).toHaveLength(0)
  })

  it('WHEN nothing is changed, or only spacing and case THEN no question is asked', () => {
    renderPage({ ...vendor, iban: 'AT611904300234573201', address_country: 'AT' } as Vendor)
    fill(address.country, 'at')
    fill(bank.iban, 'at61 1904 3002 3457 3201')
    fill(terms.netDays, '14 ')

    expect(screen.queryByText(unsaved.badge)).not.toBeInTheDocument()
    expect(reloadIsHeld()).toBe(false)
    leave()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(left()).toBeInTheDocument()
  })

  it('WHEN the texts are read in English THEN every German text of the dialog has its counterpart', () => {
    expect(Object.keys(enFinance.vendors.detail.unsaved)).toEqual(Object.keys(unsaved))
  })
})

describe('vendor contact dialog (AUT-3709)', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: contacts.edit }))
  const escape = () => fireEvent.keyDown(screen.getByLabelText(contacts.phone), { key: 'Escape' })

  it('WHEN Esc is pressed with a changed field THEN it asks; keeping holds the input, discarding closes', async () => {
    renderPage()
    open()
    fill(contacts.phone, '+43 1 234')
    escape()

    const question = await screen.findByRole('alertdialog')
    expect(question).toHaveTextContent(deCommon.discardChanges.title)
    press(deCommon.discardChanges.keep)
    expect(screen.getByLabelText(contacts.phone)).toHaveValue('+43 1 234')

    escape()
    await screen.findByRole('alertdialog')
    press(deCommon.discardChanges.confirm)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(puts()).toHaveLength(0)
  })

  it('WHEN Abbrechen is used with a changed field THEN it asks too', async () => {
    renderPage()
    open()
    fill(contacts.email, 'a@b.test')
    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.cancel }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(deCommon.discardChanges.title)
  })

  it('WHEN nothing is changed, an empty person row included THEN Esc closes without a question', async () => {
    renderPage()
    open()
    fireEvent.click(screen.getByRole('button', { name: contacts.add }))
    escape()

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN the page is left while the dialog holds input THEN the page question asks and Speichern saves it', async () => {
    renderPage()
    open()
    fill(contacts.phone, '+43 1 234')
    expect(reloadIsHeld()).toBe(true)
    const proceed = vi.fn()
    act(() => guardedNavigation(proceed))
    press(unsaved.save)

    await waitFor(() => expect(proceed).toHaveBeenCalled())
    expect(puts()).toHaveLength(1)
  })
})
