import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deCommon from '../../../../../locales/de/common.json'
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
    isPending: false,
    refetch: vi.fn(),
    ...state,
  } as never)
}

function renderList() {
  return render(
    <MemoryRouter>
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

  it('passes the campaign code and make filters to the query', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: ' SYN-9 ' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.make), { target: { value: 'Skoda' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ external_ref: 'SYN-9', make: 'Skoda', page: 1 }),
    )
  })

  it('passes the trimmed search together with code and make and resets to page 1', () => {
    mockQuery({ data: { data: [], total: 0 }, isSuccess: true })

    renderList()
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.code), { target: { value: 'SYN-9' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.make), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText(deVehicles.openCampaigns.filters.search), { target: { value: ' w-12345ab ' } })

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'w-12345ab', external_ref: 'SYN-9', make: 'Skoda', page: 1 }),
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

    expect(screen.getByRole('alert')).toHaveTextContent(deVehicles.openCampaigns.loadFailed)
  })

  it('retries the query from the error state', () => {
    const refetch = vi.fn()
    mockQuery({ isError: true, refetch })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.retry }))

    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('shows a loading status instead of an empty page while loading', () => {
    mockQuery({ isPending: true })

    renderList()

    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByText(deVehicles.openCampaigns.empty)).not.toBeInTheDocument()
  })

  it('pages through the list', () => {
    mockQuery({ data: { data: [item('a')], total: 60 }, isSuccess: true })

    renderList()
    fireEvent.click(screen.getByRole('button', { name: deVehicles.openCampaigns.next }))

    expect(noticesApi.useOpenVehicleNotices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })
})
