import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { LoanerChargeSettingsCard } from './loaner-charge-settings-card'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

const stored = {
  fuelPriceCentsPerLiter: null,
  fuelFlatFeeCents: null,
  nonTaxableRevenueGroupId: null,
  taxTypes: {
    FUEL: 'STANDARD',
    EXTRA_KM: 'STANDARD',
    CLEANING: 'STANDARD',
    TOLL: 'STANDARD',
    FINE: 'NON_TAXABLE',
    FINE_HANDLING: 'STANDARD',
    DAMAGE: 'NON_TAXABLE',
  },
}

const put = () => vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'PUT')

function renderCard(fail = false) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    if (fail && url.includes('loaner-charge-settings')) return new Response('{}', { status: 500 })
    if (url.includes('loaner-charge-settings')) return json(init?.method === 'PUT' ? JSON.parse(String(init.body)) : stored)
    return json([])
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LoanerChargeSettingsCard />
    </QueryClientProvider>,
  )
}

describe('LoanerChargeSettingsCard (AUT-3993)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('saves the price per litre and the flat fee', async () => {
    renderCard()
    fireEvent.change(await screen.findByLabelText('Literpreis (€, inkl. USt)'), { target: { value: '1,80' } })
    fireEvent.change(screen.getByLabelText('Tank-Pauschale (€, inkl. USt)'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Leihwagen-Kosten speichern' }))

    await waitFor(() => expect(put()).toBeDefined())
    expect(JSON.parse(String(put()?.[1]?.body))).toEqual({
      ...stored,
      fuelPriceCentsPerLiter: 180,
      fuelFlatFeeCents: 1000,
    })
  })

  it('saves the changed tax type of one cost kind', async () => {
    renderCard()
    const fine = await screen.findByRole('combobox', { name: 'Strafe' })
    fireEvent.click(fine)
    fireEvent.click(screen.getByRole('option', { name: 'Normalsteuersatz' }))
    fireEvent.click(screen.getByRole('button', { name: 'Leihwagen-Kosten speichern' }))

    await waitFor(() => expect(put()).toBeDefined())
    expect(JSON.parse(String(put()?.[1]?.body))).toEqual({
      ...stored,
      taxTypes: { ...stored.taxTypes, FINE: 'STANDARD' },
    })
  })

  it('refuses an amount that is none', async () => {
    renderCard()
    fireEvent.change(await screen.findByLabelText('Literpreis (€, inkl. USt)'), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Leihwagen-Kosten speichern' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Bitte gültige Beträge eingeben')
    expect(put()).toBeUndefined()
  })

  it('says so when the settings cannot be loaded', async () => {
    renderCard(true)
    expect(await screen.findByRole('alert')).toHaveTextContent('Einstellungen konnten nicht geladen werden')
  })
})
