import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n'
import enVehicleStock from '../../../../../../locales/en/vehicleStock.json'
import { ListingPriceField } from './ListingPriceField'

const api = vi.hoisted(() => ({
  warnings: [] as string[],
  history: [] as object[],
  checkStatus: 200,
  historyStatus: 200,
  requests: [] as string[],
  held: null as Promise<void> | null,
  toastError: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  fetchWithAuth: async (url: string) => {
    api.requests.push(url)
    const check = url.includes('/price-check')
    if (check) await api.held
    const status = check ? api.checkStatus : api.historyStatus
    const body = check ? { warnings: api.warnings } : { items: api.history }
    return new Response(JSON.stringify(body), { status })
  },
}))
vi.mock('sonner', () => ({ toast: { error: api.toastError } }))

registerGermanUiForTests()

afterEach(() => {
  cleanup()
  api.warnings = []
  api.history = []
  api.checkStatus = 200
  api.historyStatus = 200
  api.requests = []
  api.held = null
  api.toastError.mockReset()
})

function setup() {
  const onCommit = vi.fn()
  const onPendingChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ListingPriceField
        vehicleId="v1"
        value="15990.00"
        savedPrice="15990.00"
        issues={[]}
        onCommit={onCommit}
        onPendingChange={onPendingChange}
      />
    </QueryClientProvider>,
  )
  const input = screen.getByRole<HTMLInputElement>('textbox')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  return { input, type, onCommit, onPendingChange }
}

describe('ListingPriceField (AUT-3594)', () => {
  it('WHEN the price is typed THEN nothing is taken over before the field is left', async () => {
    const { input, type, onCommit, onPendingChange } = setup()
    type('15000')
    expect(onCommit).not.toHaveBeenCalled()
    expect(onPendingChange).toHaveBeenLastCalledWith(true)
    fireEvent.blur(input)
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith('15000'))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN a large cut below the floor is left THEN it asks without naming the cost', async () => {
    api.warnings = ['LARGE_CHANGE', 'BELOW_FLOOR']
    const { input, type, onCommit } = setup()
    type('500')
    fireEvent.blur(input)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Änderung über 20 %: .*15\.990,00.*500,00/)
    expect(dialog).toHaveTextContent('Preis unter der Untergrenze')
    expect(dialog).not.toHaveTextContent('Einstand')
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Preis speichern' }))
    expect(onCommit).toHaveBeenCalledWith('500')
  })

  it('WHEN the question is cancelled THEN the old price stays', async () => {
    api.warnings = ['BELOW_COST']
    const { input, type, onCommit } = setup()
    type('500')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Preis unter Einstand')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(input.value).toBe('15990.00')
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('WHEN the price check fails THEN the price is not taken over', async () => {
    api.checkStatus = 500
    const { input, type, onCommit } = setup()
    type('500')
    fireEvent.blur(input)
    await waitFor(() => expect(api.toastError).toHaveBeenCalledWith('Preis nicht geprüft und nicht gespeichert'))
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('WHEN the price is typed on while the check runs THEN the late answer changes nothing', async () => {
    let answer = () => {}
    api.held = new Promise<void>((resolve) => { answer = resolve })
    const { input, type, onCommit } = setup()
    type('14990')
    fireEvent.blur(input)
    type('13990')
    answer()
    await waitFor(() => expect(api.requests.some((url) => url.includes('price_gross_eur=14990'))).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onCommit).not.toHaveBeenCalled()
    expect(input.value).toBe('13990')

    fireEvent.blur(input)
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith('13990'))
  })

  it('WHEN the price is cleared THEN it is taken over without a question', () => {
    const { input, type, onCommit } = setup()
    type('')
    fireEvent.blur(input)
    expect(onCommit).toHaveBeenCalledWith('')
  })

  it('WHEN the text is no price THEN it says so and takes nothing over', () => {
    const { input, type, onCommit } = setup()
    type('abc')
    fireEvent.blur(input)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(onCommit).not.toHaveBeenCalled()
  })
})

describe('ListingPriceHistory (AUT-3594)', () => {
  const change = {
    changed_at: '2026-01-20T10:00:00.000Z',
    changed_by_name: 'Berta Beispiel',
    old_price_gross_eur: '15990.00',
    new_price_gross_eur: '14990.00',
  }

  it('WHEN the price changed THEN it shows since when, by whom and the earlier prices', async () => {
    api.history = [change, { ...change, changed_at: '2026-01-02T10:00:00.000Z', changed_by_name: null, old_price_gross_eur: null }]
    setup()
    expect(await screen.findByText('Preis zuletzt geändert am 20.01.2026 von Berta Beispiel')).toBeInTheDocument()
    expect(screen.getByText('Preisverlauf')).toBeInTheDocument()
    expect(screen.getByText(/kein Preis →/)).toBeInTheDocument()
    expect(screen.getByText(/unbekannt$/)).toBeInTheDocument()
  })

  it('WHEN nothing changed yet THEN no history is shown', async () => {
    setup()
    await waitFor(() => expect(api.requests).toHaveLength(1))
    expect(screen.queryByTestId('listing-price-history')).not.toBeInTheDocument()
  })

  it('WHEN the history cannot load THEN it says so', async () => {
    api.historyStatus = 500
    setup()
    expect(await screen.findByText('Preisverlauf nicht geladen')).toBeInTheDocument()
  })

  it('WHEN the UI is English THEN the texts are English', async () => {
    i18n.addResourceBundle('en', 'vehicleStock', enVehicleStock, true, true)
    await i18n.changeLanguage('en')
    api.history = [change]
    setup()
    expect(await screen.findByText(/Price last changed on .* by Berta Beispiel/)).toBeInTheDocument()
    await i18n.changeLanguage('de')
  })
})
