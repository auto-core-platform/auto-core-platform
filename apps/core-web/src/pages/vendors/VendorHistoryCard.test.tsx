import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { i18n } from '@/lib/i18n'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { VendorHistoryCard } from './VendorHistoryCard'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const texts = deFinance.vendors.detail.history
const actor = { actorName: 'Berta Buch', actorEmail: 'buchhaltung@example.test' }
const created = {
  action: 'CREATE',
  ...actor,
  occurredAt: '2026-03-02T09:30:00.000Z',
  changes: [{ field: 'iban', hasValues: true, oldValue: null, newValue: 'AT61************3201' }],
  confirmation: null,
}
const changed = {
  action: 'UPDATE',
  ...actor,
  occurredAt: '2026-03-03T09:30:00.000Z',
  changes: [
    { field: 'paymentTermDays', hasValues: true, oldValue: null, newValue: '30' },
    { field: 'accountNumber', hasValues: true, oldValue: '70001', newValue: '70002' },
    { field: 'address', hasValues: false, oldValue: null, newValue: null },
    { field: 'isActive', hasValues: true, oldValue: 'true', newValue: 'false' },
  ],
  confirmation: { contactName: 'Frau Huber', confirmedOn: '2026-03-03' },
}

function renderCard(status: number, body: unknown) {
  vi.mocked(fetchWithAuth).mockResolvedValue({ ok: status < 400, status, json: async () => body } as Response)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <VendorHistoryCard vendorId='vendor-1' />
    </QueryClientProvider>,
  )
}

afterEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('de')
})

describe('VendorHistoryCard (AUT-3726)', () => {
  it('starts with who created the vendor, by name, with the masked IBAN', async () => {
    renderCard(200, [created])
    const list = await screen.findByTestId('vendor-history')
    expect(list).toHaveTextContent('Angelegt von Berta Buch (buchhaltung@example.test) am')
    expect(list).toHaveTextContent('IBAN AT61************3201')
  })

  it('shows changes of terms, numbers, address and status with the confirmation', async () => {
    renderCard(200, [changed, created])
    const list = await screen.findByTestId('vendor-history')
    expect(list).toHaveTextContent('Geändert von Berta Buch')
    expect(list).toHaveTextContent('Zahlungsziel (Tage): leer → 30')
    expect(list).toHaveTextContent('Kreditorennummer: 70001 → 70002')
    expect(list).toHaveTextContent('Anschrift geändert')
    expect(list).toHaveTextContent('Status: aktiv → inaktiv')
    expect(list).toHaveTextContent('Frau Huber')
  })

  it('falls back to the email, then to unknown, and omits a missing IBAN', async () => {
    renderCard(200, [
      { ...created, actorName: null, changes: [] },
      { ...created, actorName: null, actorEmail: null, occurredAt: '2026-03-01T09:30:00.000Z', changes: [] },
    ])
    const list = await screen.findByTestId('vendor-history')
    expect(list).toHaveTextContent('Angelegt von buchhaltung@example.test am')
    expect(list).toHaveTextContent(`Angelegt von ${texts.unknownActor} am`)
    expect(list).not.toHaveTextContent('IBAN')
  })

  it('shows the empty state', async () => {
    renderCard(200, [])
    expect(await screen.findByText(texts.empty)).toBeInTheDocument()
  })

  it('shows the load error', async () => {
    renderCard(500, {})
    expect(await screen.findByRole('alert')).toHaveTextContent(texts.loadFailed)
  })

  it('is translated to English', async () => {
    i18n.addResourceBundle('en', 'finance', enFinance, true, true)
    await i18n.changeLanguage('en')
    renderCard(200, [created])
    expect(await screen.findByTestId('vendor-history')).toHaveTextContent('Created by Berta Buch')
    expect(screen.getByText(enFinance.vendors.detail.history.title)).toBeInTheDocument()
  })
})
