import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deVehicles } from '@/test/de-vehicles'
import OpenCampaignsList from './OpenCampaignsList'

vi.mock('@/api/vehicle-notices')

const item = (id: string) =>
  ({
    id,
    type: 'CAMPAIGN',
    title: `Synthetic campaign ${id}`,
    external_ref: 'SYN-9',
    workshop_order_id: null,
    workshop_order_number: null,
    vehicle: { id: 'v-1', make: 'Skoda', model: 'Octavia', plate: 'W-1234' },
  }) as never

function mockQuery(state: Record<string, unknown>) {
  vi.mocked(noticesApi.useOpenVehicleNotices).mockReturnValue({
    data: undefined,
    isError: false,
    isSuccess: false,
    ...state,
  } as never)
}

function renderList(url = '/') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <OpenCampaignsList />
    </MemoryRouter>,
  )
}

describe('OpenCampaignsList', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it('lists open campaigns with a link to the vehicle', () => {
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList()

    expect(screen.getByText('Synthetic campaign a')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Skoda Octavia/ }).getAttribute('href')).toBe('/vehicles/v-1')
  })

  it('starts filtered on the campaign code from the URL (AUT-1798)', () => {
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })

    renderList('/vehicles/open-campaigns?code=UIA-RC-77')

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-77')
    expect(vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls[0][0]).toMatchObject({ external_ref: 'UIA-RC-77' })
  })

  it('passes the campaign code and make filters to the query', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: ' SYN-9 ' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.make), { target: { value: 'Skoda' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ external_ref: 'SYN-9', make: 'Skoda', page: 1 }),
    )
  })

  it('shows the empty state', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()

    expect(screen.getByText(deVehicles.openCampaigns.empty).textContent).toBe(deVehicles.openCampaigns.empty)
  })

  it('shows the error state', () => {
    mockQuery({ isError: true })

    renderList()

    expect(screen.getByRole('alert').textContent).toBe(deVehicles.openCampaigns.loadFailed)
  })

  it('pages through the list', () => {
    mockQuery({ data: { data: [item('a')], total: 60 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.next }))

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })
})
