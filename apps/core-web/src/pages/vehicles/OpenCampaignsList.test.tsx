import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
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

  it('applies a code from the URL while the list is already open (AUT-1798)', () => {
    mockQuery({ data: { data: [item('a')], total: 1 }, isSuccess: true })
    let go: (to: string) => void = () => undefined
    function Nav() {
      go = useNavigate()
      return null
    }
    render(
      <MemoryRouter initialEntries={['/vehicles/open-campaigns']}>
        <Nav />
        <OpenCampaignsList />
      </MemoryRouter>,
    )
    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('')

    act(() => go('/vehicles/open-campaigns?code=UIA-RC-77'))

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-77')
    const calls = vi.mocked(noticesApi.useOpenVehicleNotices).mock.calls
    expect(calls[calls.length - 1][0]).toMatchObject({ external_ref: 'UIA-RC-77', page: 1 })

    act(() => go('/vehicles/open-campaigns?code=UIA-RC-78'))

    expect((screen.getByLabelText(deVehicles.openCampaigns.filters.code) as HTMLInputElement).value).toBe('UIA-RC-78')
  })

  it('shows the due date with remaining time, marking overdue rows, and the due mileage', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
    try {
      mockQuery({
        data: {
          data: [
            { ...(item('a') as object), due_date: '2026-11-15', due_mileage: null },
            { ...(item('b') as object), due_date: '2027-03-31', due_mileage: 120000 },
            { ...(item('c') as object), due_date: null, due_mileage: null },
          ],
          total: 3,
        },
        isSuccess: true,
      })

      renderList()

      expect(screen.getByText('Fällig am 15.11.2026')).toBeTruthy()
      expect(screen.getByText('Überfällig seit 21 Tagen')).toBeTruthy()
      expect(screen.getByText('Fällig am 31.03.2027')).toBeTruthy()
      expect(screen.getByText('In 115 Tagen')).toBeTruthy()
      expect(screen.getByText(/Fällig bei 120/)).toBeTruthy()
      expect(screen.getAllByTestId('open-campaign-due')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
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
