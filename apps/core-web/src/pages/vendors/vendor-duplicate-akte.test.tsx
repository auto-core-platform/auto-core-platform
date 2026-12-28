import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorAddressCard } from './VendorAddressCard'
import { VendorBankCard } from './VendorBankCard'
import { VendorSaveBar } from './VendorSaveBar'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const dialog = deFinance.vendors.dialog
const vendor = { id: 'vendor-1', name: 'Teile Mueller', iban: null, bic: null } as Vendor
const probes: Array<Record<string, string>> = []

const candidate = (matchedOn: string[]) => ({ id: 'v-2', name: 'Teile Müller GmbH', accountNumber: null, matchedOn })

function mockApi(candidates: unknown[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const isProbe = String(input).endsWith('/duplicates')
    if (isProbe) probes.push(JSON.parse(String(init?.body)))
    return { ok: true, status: 200, json: async () => (isProbe ? candidates : []) } as Response
  })
}

function renderCard(card: React.ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VendorSaveBar>{card}</VendorSaveBar>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Vendor page duplicate hint (AUT-3707)', () => {
  beforeEach(() => {
    probes.length = 0
  })

  it('names the reason and links the vendor when the VAT ID is added', async () => {
    mockApi([candidate(['similarName', 'vatId'])])
    renderCard(<VendorAddressCard vendor={vendor} canEdit />)
    fireEvent.change(screen.getByLabelText(deFinance.vendors.detail.address.vatId), { target: { value: 'ATU12345678' } })

    const hint = await screen.findByTestId('vendor-duplicate-hint')
    expect(hint).toHaveTextContent('Teile Müller GmbH')
    expect(hint).toHaveTextContent(`${dialog.duplicateMatchSimilarName}, ${dialog.duplicateMatchVatId}`)
    expect(screen.getByRole('link', { name: dialog.openExisting })).toHaveAttribute('href', '/vendors/v-2')
    expect(probes.at(-1)).toEqual({ vatId: 'ATU12345678', excludeId: 'vendor-1' })
    expect(screen.getByRole('button', { name: deFinance.vendors.detail.saveBar.save })).toBeEnabled()
  })

  it('names the same IBAN when the IBAN is added', async () => {
    mockApi([candidate(['iban'])])
    renderCard(<VendorBankCard vendor={vendor} canEdit />)
    fireEvent.change(screen.getByLabelText('IBAN'), { target: { value: 'AT611904300234573201' } })

    expect(await screen.findByTestId('vendor-duplicate-hint')).toHaveTextContent(dialog.duplicateMatchIban)
    expect(probes.at(-1)).toEqual({ iban: 'AT611904300234573201', excludeId: 'vendor-1' })
  })

  it('shows no hint without a match', async () => {
    mockApi([])
    renderCard(<VendorBankCard vendor={{ ...vendor, iban: 'AT611904300234573201' }} canEdit />)

    await waitFor(() => expect(probes).toHaveLength(1))
    expect(screen.queryByTestId('vendor-duplicate-hint')).not.toBeInTheDocument()
  })

  it('does not ask for a read-only card', async () => {
    mockApi([candidate(['iban'])])
    renderCard(<VendorBankCard vendor={{ ...vendor, iban: 'AT61************3201' }} canEdit={false} />)

    await screen.findByText(deFinance.vendors.detail.bank.historyEmpty)
    expect(probes).toHaveLength(0)
  })
})
