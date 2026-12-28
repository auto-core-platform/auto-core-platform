import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorBankCard } from './VendorBankCard'
import { VendorOrderingCard } from './VendorOrderingCard'
import { VendorPaymentTermsCard } from './VendorPaymentTermsCard'
import { VendorSaveBar } from './VendorSaveBar'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const detail = deFinance.vendors.detail
const vendor = { id: 'vendor-1', name: 'Lieferant', iban: null, bic: null } as Vendor

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

let puts: Array<Record<string, unknown>>
/** Answers per PUT in order; a missing one succeeds. */
let answers: Response[]

beforeEach(() => {
  puts = []
  answers = []
  vi.mocked(fetchWithAuth).mockImplementation((_input, init) => {
    if (init?.method !== 'PUT') return Promise.resolve(json(200, []))
    puts.push(JSON.parse(String(init.body)))
    return Promise.resolve(answers.shift() ?? json(200, vendor))
  })
})
afterEach(() => vi.clearAllMocks())

function renderCards(stored: Partial<Vendor> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const current = { ...vendor, ...stored }
  render(
    <QueryClientProvider client={client}>
      <VendorSaveBar>
        <VendorAddressCard vendor={current} canEdit />
        <VendorOrderingCard vendor={current} canEdit />
        <VendorBankCard vendor={current} canEdit />
        <VendorPaymentTermsCard vendor={current} canEdit />
      </VendorSaveBar>
    </QueryClientProvider>,
  )
}

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const saveButtons = () => screen.queryAllByRole('button', { name: detail.saveBar.save })

describe('VendorSaveBar (AUT-3710)', () => {
  it('WHEN nothing is changed THEN no save button is shown', () => {
    renderCards()
    expect(screen.queryByTestId('vendor-save-bar')).not.toBeInTheDocument()
    expect(saveButtons()).toHaveLength(0)
  })

  it('WHEN the bar is shown THEN its height is published for toasts and scrolling, and removed with it', () => {
    renderCards()
    const height = () => document.documentElement.style.getPropertyValue('--sticky-bottom-chrome-h')
    expect(height()).toBe('')
    fill(detail.address.city, 'Graz')
    expect(screen.getByTestId('vendor-save-bar')).toHaveAttribute('data-sticky-bottom-chrome')
    expect(height()).not.toBe('')
    fill(detail.address.city, '')
    expect(height()).toBe('')
  })

  it('WHEN four cards are changed THEN one button saves all of them', async () => {
    renderCards()
    fill(detail.address.city, 'Graz')
    fill(detail.ordering.leadDays, '2')
    fill(detail.bank.bic, 'BKAUATWW')
    fill(detail.paymentTerms.netDays, '14')

    expect(saveButtons()).toHaveLength(1)
    expect(screen.getByTestId('vendor-save-bar')).toHaveTextContent(
      [detail.address.title, detail.ordering.title, detail.bank.title, detail.paymentTerms.title].join(', '),
    )
    fireEvent.click(saveButtons()[0])

    await waitFor(() => expect(puts).toHaveLength(4))
    expect(puts[0]).toMatchObject({ addressCity: 'Graz' })
    expect(puts[1]).toMatchObject({ deliveryLeadDays: 2 })
    expect(puts[2]).toMatchObject({ bic: 'BKAUATWW' })
    expect(puts[3]).toMatchObject({ paymentTermDays: 14 })
  })

  it('WHEN Enter submits one card THEN every changed card is saved', async () => {
    renderCards()
    fill(detail.address.city, 'Graz')
    fill(detail.bank.bic, 'BKAUATWW')
    fireEvent.submit(screen.getByTestId('vendor-address-form'))

    await waitFor(() => expect(puts).toHaveLength(2))
  })

  it('WHEN one card is refused THEN the error stands at its field, gets the focus and the others are saved', async () => {
    answers = [json(400, { statusCode: 400, code: 'VENDOR_COUNTRY_INVALID' })]
    renderCards()
    fill(detail.address.country, 'XX')
    fill(detail.bank.bic, 'BKAUATWW')
    fireEvent.click(saveButtons()[0])

    expect(await screen.findByRole('alert')).toHaveTextContent(deErrors.codes.VENDOR_COUNTRY_INVALID)
    await waitFor(() => expect(puts).toHaveLength(2))
    await waitFor(() => expect(screen.getByLabelText(detail.address.country)).toHaveFocus())
    expect(screen.getByTestId('vendor-save-bar')).toHaveTextContent(detail.address.title)
  })

  it('WHEN only a half-typed order cut-off is there THEN the bar is shown and saving marks the field', async () => {
    renderCards()
    fill(detail.ordering.cutoff, '1')
    fireEvent.click(saveButtons()[0])

    await waitFor(() => expect(screen.getByLabelText(detail.ordering.cutoff)).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveTextContent(detail.ordering.errors.cutoff)
    expect(puts).toHaveLength(0)
  })

  it('WHEN the IBAN confirmation is missing THEN the button says why and nothing is sent', () => {
    renderCards({ iban: 'AT611904300234573201' })
    fill(detail.address.city, 'Graz')
    fill(detail.bank.iban, 'DE89370400440532013000')

    expect(saveButtons()[0]).toBeDisabled()
    expect(saveButtons()[0]).toHaveAccessibleDescription(detail.bank.confirmMissing)
    fireEvent.submit(screen.getByTestId('vendor-address-form'))
    expect(puts).toHaveLength(0)
  })
})
