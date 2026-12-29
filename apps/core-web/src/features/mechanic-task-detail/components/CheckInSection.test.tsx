import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MechanicCheckIn } from '@/api/mechanic'
import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckInSection } from './CheckInSection'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

registerGermanUiForTests()

const checkIn: MechanicCheckIn = {
  warningLights: ['Motorleuchte'],
  keyCount: 2,
  odometer: 61000,
  damages: [
    { id: 'd1', zoneId: 'BONNET', type: 'SCRATCH', note: 'alter Kratzer', photoUrls: ['https://signed/1'] },
    { id: 'd2', zoneId: 'ROOF', type: 'DENT', note: '', photoUrls: [] },
  ],
}

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function mockApi(...responses: Response[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async () => responses.shift()?.clone() ?? respond({}, 500))
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CheckInSection taskId="t1" />
    </QueryClientProvider>,
  )
}

const line = () => screen.findByRole('button', { name: /Bei Annahme/ })

describe('CheckInSection', () => {
  beforeEach(async () => {
    await ensureNamespaceLoaded('workshop')
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('sums up the check-in in one line and shows damage and photos after one tap, read only', async () => {
    mockApi(respond({ checkIn }), respond({ checkIn }))
    renderSection()

    const toggle = await line()
    expect(toggle.textContent).toBe('Bei Annahme: Motorleuchte, 2 Schäden, 2 Schlüssel')
    expect(screen.queryByText('alter Kratzer', { exact: false })).toBeNull()

    fireEvent.click(toggle)

    expect(screen.getByText('Motorhaube')).toBeTruthy()
    expect(screen.getByText(/Kratzer — alter Kratzer/)).toBeTruthy()
    expect(screen.getByText(/61.000 km/)).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Foto 1: Motorhaube' }).getAttribute('src')).toBe('https://signed/1')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getAllByRole('button')).toEqual([toggle])
  })

  it('says so when no damage, warning light or readable mileage was recorded', async () => {
    const empty = { warningLights: [], keyCount: 1, odometer: null, damages: [] }
    mockApi(respond({ checkIn: empty }), respond({ checkIn: empty }))
    renderSection()

    const toggle = await line()
    expect(toggle.textContent).toBe('Bei Annahme: keine Schäden, 1 Schlüssel')
    fireEvent.click(toggle)

    expect(screen.getByText('Keine Schäden erfasst')).toBeTruthy()
    expect(screen.getByText('Keine')).toBeTruthy()
    expect(screen.getByText('nicht ablesbar')).toBeTruthy()
  })

  it('shows nothing without a completed check-in', async () => {
    mockApi(respond({ checkIn: null }))
    const { container } = renderSection()

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/mechanic/tasks/t1/check-in'))
    await waitFor(() => expect(container.textContent).toBe(''))
  })

  it('offers a reload when loading fails', async () => {
    mockApi(respond({}, 500), respond({ checkIn }))
    renderSection()

    expect((await screen.findByRole('alert')).textContent).toContain('Annahme nicht geladen')
    fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }))

    expect(await line()).toBeTruthy()
  })

  it('reads English', async () => {
    await changeUiLanguage('en')
    mockApi(respond({ checkIn }))
    renderSection()

    const toggle = await screen.findByRole('button', { name: /At check-in/ })
    expect(toggle.textContent).toBe('At check-in: Motorleuchte, 2 damage marks, 2 keys')
  })
})
