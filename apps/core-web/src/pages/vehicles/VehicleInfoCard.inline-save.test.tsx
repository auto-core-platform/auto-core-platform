import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deErrors from '../../../../../locales/de/errors.json'
import { createHttpError } from '@/lib/error-utils'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VehicleInfoCard } from './VehicleInfoCard'
import type { VehicleDetailResponse } from './vehicle-detail-model'

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: null } }),
}))
vi.mock('@/api/vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicles')>()),
  useUpdateVehicle: () => ({ mutateAsync: mocks.mutateAsync }),
}))
vi.mock('./useVehiclePlateInlineSave', () => ({ useVehiclePlateInlineSave: () => ({ savePlate: vi.fn(), notice: null }) }))
vi.mock('@/components/vehicles/VehicleGewaehrleistungSection', () => ({ VehicleGewaehrleistungSection: () => null }))
vi.mock('@/components/custom-fields/CustomFieldsSection', () => ({ CustomFieldsSection: () => null }))

registerGermanUiForTests()

const vehicle = {
  id: 'veh-1',
  year: 2018,
  make: 'Audi',
  model: 'A4',
  first_registration_date: '2021-04-10',
  co2_wltp_g_km: 120,
  pickerl_due: null,
  sales: [],
  customer: null,
} as unknown as VehicleDetailResponse

function renderCard() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <VehicleInfoCard vehicle={vehicle} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const refused = (code: string) => createHttpError('refused', 400, { code })

function openDate() {
  fireEvent.click(screen.getByRole('button', { name: '10.04.2021' }))
  return screen.getByRole('textbox', { name: 'Erstzulassung' })
}

function typeAndEnter(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

beforeEach(() => {
  mocks.mutateAsync.mockReset().mockResolvedValue({})
})
afterEach(cleanup)

describe('Erstzulassung in the Akte (AUT-3645)', () => {
  it.each(['1.5.2018', '01.05.2018', '01052018'])('WHEN "%s" is entered THEN 2018-05-01 is saved', async (text) => {
    renderCard()
    const input = openDate()
    expect(input).toHaveValue('10.04.2021')

    typeAndEnter(input, text)

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'veh-1', data: { first_registration_date: '2018-05-01' } }),
    )
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Erstzulassung' })).not.toBeInTheDocument())
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('WHEN the text is no date THEN the field stays open with the text and the reason, and nothing is sent', async () => {
    renderCard()
    const input = openDate()

    typeAndEnter(input, '31.02.2018')

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(input).toHaveValue('31.02.2018')
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('WHEN the server refuses the date THEN the field keeps it, shows the reason and does not send it again', async () => {
    mocks.mutateAsync.mockImplementation(async () => { throw refused('VEHICLE_FIRST_REGISTRATION_DATE_FUTURE') })
    renderCard()
    const input = openDate()

    typeAndEnter(input, '01.05.2090')

    expect(await screen.findByText(deErrors.codes.VEHICLE_FIRST_REGISTRATION_DATE_FUTURE)).toBeInTheDocument()
    expect(input).toHaveValue('01.05.2090')
    fireEvent.blur(input)
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('WHEN the field is emptied THEN the date is cleared', async () => {
    renderCard()

    typeAndEnter(openDate(), '')

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'veh-1', data: { first_registration_date: null } }),
    )
  })

  it.each([
    ['the field is left unchanged', (input: HTMLElement) => fireEvent.blur(input)],
    ['Escape is pressed', (input: HTMLElement) => {
      fireEvent.change(input, { target: { value: '01.05.2018' } })
      fireEvent.keyDown(input, { key: 'Escape' })
    }],
  ])('WHEN %s THEN the field closes without a request', async (_case, leave) => {
    renderCard()

    leave(openDate())

    expect(await screen.findByRole('button', { name: '10.04.2021' })).toBeInTheDocument()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })
})

describe('CO₂ in the Akte (AUT-3645)', () => {
  it.each([
    ['9999', 'server', deErrors.codes.VEHICLE_CO2_WLTP_OUT_OF_RANGE],
    ['12.5', 'field', 'CO₂ muss eine ganze Zahl zwischen 0 und 600 sein'],
  ])('WHEN "%s" is refused (%s check) THEN the field stays open with the value and the reason', async (value, _check, reason) => {
    mocks.mutateAsync.mockImplementation(async () => { throw refused('VEHICLE_CO2_WLTP_OUT_OF_RANGE') })
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: '120' }))
    const input = screen.getByRole('textbox', { name: /CO₂.*WLTP/ })

    typeAndEnter(input, value)

    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(input).toHaveValue(value)
  })
})
