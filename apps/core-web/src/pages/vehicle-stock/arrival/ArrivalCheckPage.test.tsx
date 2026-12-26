import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deVehicleStock from '../../../../../../locales/de/vehicleStock.json'
import ArrivalCheckPage from './ArrivalCheckPage'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const downscale = vi.hoisted(() => vi.fn<() => Promise<string>>())
vi.mock('@/pages/workshop/loaner-damage', () => ({ downscalePhoto: downscale }))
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

let palette: ReturnType<typeof useMountedPageActions> = []
function Palette() {
  const actions = useMountedPageActions()
  useEffect(() => {
    palette = actions
  })
  return null
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ArrivalCheckPage />
        <Palette />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const chooseCar = async () => fireEvent.click(await screen.findByRole('button', { name: /Audi A4/ }))

async function addDamageWithPhoto() {
  fireEvent.click(screen.getByRole('button', { name: de.addDamage }))
  fireEvent.change(screen.getByLabelText(de.place), { target: { value: 'Tür links' } })
  fireEvent.change(screen.getByLabelText(de.photo), { target: { files: [new File(['x'], 'door.jpg', { type: 'image/jpeg' })] } })
  await screen.findByRole('img', { name: de.photo })
}

beforeEach(() => {
  downscale.mockReset()
  downscale.mockResolvedValue('data:image/jpeg;base64,AAAA')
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

  it('counts the photo of a check that was not sent and sends it again with the photo', async () => {
    post = () => Promise.reject(new TypeError('Failed to fetch'))
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    await addDamageWithPhoto()
    fireEvent.click(screen.getByRole('button', { name: de.save }))

    expect((await screen.findByRole('alert')).textContent).toBe(de.offline.replace('{{count}}', '1'))

    post = async () => json({ id: 'check-1' }, 201)
    window.dispatchEvent(new Event('online'))

    await waitFor(() => expect(posted).toHaveLength(2))
    expect(posted[1]).toEqual(posted[0])
    expect(posted[1]).toMatchObject({ damages: [{ photo_data_url: 'data:image/jpeg;base64,AAAA' }] })
  })

  it('does not save while a photo is processed, then sends it', async () => {
    let finish: (photo: string) => void = () => {}
    downscale.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    fireEvent.click(screen.getByRole('button', { name: de.addDamage }))
    fireEvent.change(screen.getByLabelText(de.place), { target: { value: 'Tür links' } })
    fireEvent.change(screen.getByLabelText(de.photo), {
      target: { files: [new File(['x'], 'door.jpg', { type: 'image/jpeg' })] },
    })

    const save = screen.getByRole('button', { name: de.save }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(de.photoPending)
    fireEvent.click(save)
    // Cmd+K offers the same save and does not send either.
    act(() => palette.forEach((action) => action.onSelect()))
    expect(posted).toHaveLength(0)

    await act(async () => finish('data:image/jpeg;base64,BBBB'))
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: de.save }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({ damages: [{ photo_data_url: 'data:image/jpeg;base64,BBBB' }] })
  })

  it('does not send the old all-OK after a finding was added, and saves the finding under a new id', async () => {
    post = () => Promise.reject(new TypeError('Failed to fetch'))
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.allOk }))
    await screen.findByRole('alert')

    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    await addDamageWithPhoto()
    post = async () => json({ id: 'check-1' }, 201)
    window.dispatchEvent(new Event('online'))

    expect(posted).toHaveLength(1)
    expect(screen.getByLabelText(de.place)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: de.save }))
    await waitFor(() => expect(posted).toHaveLength(2))
    const [first, second] = posted as { client_request_id: string }[]
    expect(second).toMatchObject({ damages: [{ place: 'Tür links' }] })
    expect(second.client_request_id).not.toBe(first.client_request_id)
  })

  it('offers the save button that is on screen in Cmd+K, running the same save', async () => {
    renderPage()
    await chooseCar()
    expect(palette.map((action) => action.label)).toEqual([de.allOk])

    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    expect(palette.map((action) => action.label)).toEqual([de.save])
    act(() => palette[0].onSelect())

    await waitFor(() => expect(posted).toHaveLength(1))
  })

  it('does not save a mileage it cannot read, and reads a thousands separator', async () => {
    renderPage()
    await chooseCar()
    fireEvent.click(screen.getByRole('button', { name: de.withFindings }))
    fireEvent.change(screen.getByLabelText(de.mileage), { target: { value: '12,5 km' } })
    fireEvent.click(screen.getByRole('button', { name: de.save }))

    expect(screen.getByRole('alert').textContent).toBe(de.numberInvalid.replace('{{max}}', '9999999'))
    expect(posted).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(de.mileage), { target: { value: '12.500' } })
    fireEvent.click(screen.getByRole('button', { name: de.save }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0]).toMatchObject({ mileage: 12500 })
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
