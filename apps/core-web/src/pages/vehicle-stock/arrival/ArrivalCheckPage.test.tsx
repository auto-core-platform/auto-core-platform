import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deVehicleStock from '../../../../../../locales/de/vehicleStock.json'
import ArrivalCheckPage from './ArrivalCheckPage'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const de = deVehicleStock.arrival
const fetchMock = vi.mocked(fetchWithAuth)
const car = {
  id: 'veh-1',
  vin: 'WAUZZZ8K9BA000001',
  make: 'Audi',
  model: 'A4',
  plate: null,
  mileage: 12,
  trade_in: false,
  ordered_options: [{ label_de: 'Anhängerkupplung', label_en: 'Tow bar' }],
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let candidates: unknown[]
let post: () => Promise<Response>
const posted: unknown[] = []

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ArrivalCheckPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const chooseCar = async () => fireEvent.click(await screen.findByRole('button', { name: /Audi A4/ }))

beforeEach(() => {
  candidates = [car]
  posted.length = 0
  post = async () => json({ id: 'check-1' }, 201)
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)))
      return post()
    }
    if (String(url).includes('/candidates')) return json(candidates)
    return json({ data: [{ id: 'vendor-1', name: 'Spedition Huber' }], meta: {} })
  })
})

afterEach(cleanup)

describe('ArrivalCheckPage', () => {
  it('saves a check without a finding with one tap after choosing the car', async () => {
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.allOk }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({ vehicle_id: 'veh-1', origin: 'DELIVERY', mileage: 12 })
    expect(posted[0]).not.toHaveProperty('damages')
    // Saved: back to the choice of the car.
    expect(await screen.findByLabelText(de.search)).toBeTruthy()
  })

  it('offers the ordered options as missing equipment and sends damage with its place', async () => {
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    fireEvent.click(screen.getByRole('button', { name: de.addDamage }))
    fireEvent.click(screen.getByRole('button', { name: de.save }))
    expect(screen.getByRole('alert').textContent).toBe(de.placeMissing)
    expect(posted).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(de.place), { target: { value: 'Tür links' } })
    fireEvent.click(screen.getByLabelText('Anhängerkupplung'))
    fireEvent.click(screen.getByRole('button', { name: de.save }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({
      damages: [{ place: 'Tür links' }],
      missing_items: ['Anhängerkupplung'],
    })
  })

  it('says that nothing was sent without a network and sends the same request when it is back', async () => {
    post = () => Promise.reject(new TypeError('Failed to fetch'))
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.allOk }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(de.offline.replace('{{count}}', '0'))

    post = async () => json({ id: 'check-1' }, 201)
    window.dispatchEvent(new Event('online'))

    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1]).toEqual(posted[0])
    expect(await screen.findByLabelText(de.search)).toBeTruthy()
  })

  it('shows the message of the API when it refuses the check', async () => {
    post = async () => json({ code: 'VEHICLE_ARRIVAL_VEHICLE_NOT_FOUND', message: 'x' }, 404)
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.allOk }))

    expect((await screen.findByRole('alert')).textContent).toContain('nicht im Bestand')
    expect(screen.getByRole('button', { name: de.allOk })).toBeTruthy()
  })

  it('says when there is no car to check', async () => {
    candidates = []
    renderPage()
    expect((await screen.findByText(de.noCars)).textContent).toBe(de.noCars)
  })
})
