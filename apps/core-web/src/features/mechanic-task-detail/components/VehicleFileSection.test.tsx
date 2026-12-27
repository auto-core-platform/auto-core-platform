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

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <VehicleFileSection taskId="t1" />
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
    vi.mocked(fetchWithAuth).mockResolvedValue(respond(file))

    open()

    expect(await screen.findByText('CHZB')).toBeTruthy()
    expect(screen.getByText('Benzin')).toBeTruthy()
    expect(screen.getByText('66 kW')).toBeTruthy()
    expect(screen.getByText(/15\. März 2016/)).toBeTruthy()
    expect(screen.getByText('Zahnriemen, Wasserpumpe')).toBeTruthy()
    expect(screen.getByText(/61.000 km/)).toBeTruthy()
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/mechanic/tasks/t1/vehicle-file')
  })

  it('loads nothing while closed', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <VehicleFileSection taskId="t1" />
      </QueryClientProvider>,
    )

    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('shows placeholders and the empty text without data or visits, in English too', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('workshop')
    vi.mocked(fetchWithAuth).mockResolvedValue(
      respond({ engineCode: null, firstRegistrationDate: null, fuelType: null, powerKw: null, visits: [] }),
    )

    open()

    expect(await screen.findByText('No earlier visits')).toBeTruthy()
    expect(screen.getByText('Engine code')).toBeTruthy()
    expect(screen.getAllByText('—')).toHaveLength(4)
  })

  it('offers a retry when loading fails', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(respond({}, 500)).mockResolvedValueOnce(respond(file))

    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut laden' }))

    expect(await screen.findByText('CHZB')).toBeTruthy()
    expect(fetchWithAuth).toHaveBeenCalledTimes(2)
  })
})
