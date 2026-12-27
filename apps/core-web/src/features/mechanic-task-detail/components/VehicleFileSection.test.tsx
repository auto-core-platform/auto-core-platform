import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MechanicVehicleFile } from '@/api/mechanic'
import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VehicleFileSection } from './VehicleFileSection'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

registerGermanUiForTests()

const file: MechanicVehicleFile = {
  engineCode: 'CHZB',
  firstRegistrationDate: '2016-03-15',
  fuelType: 'PETROL',
  powerKw: 66,
  visits: [{ orderId: 'o1', date: '2026-05-04T08:00:00.000Z', odometer: 61000, work: ['Zahnriemen', 'Wasserpumpe'] }],
}

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const notice = (id: string, type: string, title: string) => ({ id, type, title, status: 'OPEN', body: null })

/** Answers the notices request apart from the vehicle file requests, which are taken in order. */
function mockApi(files: Response[], notices: () => Response = () => respond({ data: [] })) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
    String(url).includes('/notices') ? notices() : (files.shift() ?? respond({}, 500)),
  )
}

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <VehicleFileSection taskId="t1" vehicleId="v1" />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Technik & Historie|Specs & history/ }))
}

describe('VehicleFileSection', () => {
  beforeEach(async () => {
    await ensureNamespaceLoaded('workshop')
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('shows technical data and last visits after one tap', async () => {
    mockApi([respond(file)])

    open()

    expect(await screen.findByText('CHZB')).toBeTruthy()
    expect(screen.getByText('Benzin')).toBeTruthy()
    expect(screen.getByText('66 kW')).toBeTruthy()
    expect(screen.getByText(/15\. März 2016/)).toBeTruthy()
    expect(screen.getByText('Zahnriemen, Wasserpumpe')).toBeTruthy()
    expect(screen.getByText(/61.000 km/)).toBeTruthy()
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/mechanic/tasks/t1/vehicle-file')
  })

  it('shows the open remarks and due services the banner leaves out, without repeating its warnings', async () => {
    mockApi([respond(file)], () =>
      respond({
        data: [
          notice('n1', 'REMARK', 'Radschloss im Handschuhfach'),
          notice('n2', 'SERVICE_DUE', 'Zahnriemen fällig'),
          notice('n3', 'WARNING', 'Hochvolt beachten'),
        ],
      }),
    )

    open()

    expect(await screen.findByText('Radschloss im Handschuhfach')).toBeTruthy()
    expect(screen.getByText('Zahnriemen fällig')).toBeTruthy()
    expect(screen.queryByText('Hochvolt beachten')).toBeNull()
  })

  it('says when the notices could not be loaded', async () => {
    mockApi([respond(file)], () => respond({}, 500))

    open()

    expect((await screen.findByRole('alert')).textContent).toContain('Hinweise nicht geladen')
  })

  it('loads nothing while closed', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <VehicleFileSection taskId="t1" vehicleId="v1" />
      </QueryClientProvider>,
    )

    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('shows placeholders and the empty text without data or visits, in English too', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('workshop')
    mockApi([respond({ engineCode: null, firstRegistrationDate: null, fuelType: null, powerKw: null, visits: [] })])

    open()

    expect(await screen.findByText('No earlier visits')).toBeTruthy()
    expect(screen.getByText('Engine code')).toBeTruthy()
    expect(screen.getAllByText('—')).toHaveLength(4)
  })

  it('offers a retry when loading fails', async () => {
    mockApi([respond({}, 500), respond(file)])

    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut laden' }))

    expect(await screen.findByText('CHZB')).toBeTruthy()
    const fileCalls = vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).endsWith('/vehicle-file'))
    expect(fileCalls).toHaveLength(2)
  })
})
