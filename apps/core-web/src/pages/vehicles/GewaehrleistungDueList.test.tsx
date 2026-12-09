import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import GewaehrleistungDueList from './GewaehrleistungDueList'
import * as dueListApi from '@/api/gewaehrleistung-due-list'
import { deVehicles } from '@/test/de-vehicles'
import { accessForRole } from '@/access/test-access'

vi.mock('@/api/gewaehrleistung-due-list')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/follow-up', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/follow-up')>()),
  useFollowUpHistory: () => ({ data: { data: [] }, isLoading: false, isError: false }),
  useRecordFollowUp: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('GewaehrleistungDueList', () => {
  it('resets pagination when the due window changes', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: `sale-${index}`,
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2026-10-15',
      presumption_ends_on: '2026-10-15',
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '' },
      vehicle: { id: `vehicle-${index}`, plate: `AB-${index}`, make: 'Example', model: 'Car', year: 2020 },
    }))
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due?page=3']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByText('3', { selector: 'span' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Zeitraum'), { target: { value: '60' } })

    await waitFor(() => expect(screen.getByText('1', { selector: 'span' })).toBeInTheDocument())
    expect(screen.getByText('AB-0 · 2020')).toBeInTheDocument()
  })

  it('uses the same Basisfrist and Vermutungsfrist terms as the vehicle card', () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByText('Basisfrist bis')).toBeInTheDocument()
    expect(screen.getByText('Vermutungsfrist bis')).toBeInTheDocument()
    expect(screen.queryByText('Gewährleistung bis')).not.toBeInTheDocument()
  })

  describe('follow-up stand (AUT-1769)', () => {
    const baseRow = (id: string) => ({
      id,
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2027-01-15',
      presumption_ends_on: null,
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '' },
      vehicle: { id: `vehicle-${id}`, plate: `W-${id}`, make: 'Example', model: 'Car', year: 2020 },
      follow_up: null,
      work_order: null,
    })
    const mockRows = (rows: unknown[]) =>
      vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
        infinite: false,
        rows,
        isLoading: false,
        isError: false,
      } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)
    const renderList = () =>
      render(
        <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
          <GewaehrleistungDueList />
        </MemoryRouter>,
      )

    it('shows open, in progress and the work order with a link per case', () => {
      mockRows([
        baseRow('a'),
        {
          ...baseRow('b'),
          follow_up: {
            id: 'fu-1',
            outcome: 'NO_ANSWER',
            status: 'IN_PROGRESS',
            note: 'Mailbox besprochen',
            follow_up_on: '2027-01-02',
            actor_name: 'Eva Berger',
            created_at: '2026-12-08T09:00:00.000Z',
            is_current: true,
          },
          work_order: { id: 'wo-1', order_number: 'WO-2026-0009', status: 'SCHEDULED', scheduled_start_at: '2026-12-12T08:00:00.000Z' },
        },
      ])
      renderList()

      expect(screen.getByText(deVehicles.followUp.stand.OPEN, { selector: 'span' })).toBeInTheDocument()
      expect(screen.getByText(deVehicles.followUp.stand.IN_PROGRESS, { selector: 'span' })).toBeInTheDocument()
      expect(screen.getByText(/Nicht erreicht · .* · Eva Berger/)).toBeInTheDocument()
      expect(screen.getByText('Mailbox besprochen')).toBeInTheDocument()
      expect(screen.getByText(/Wiedervorlage/)).toBeInTheDocument()
      const link = screen.getByRole('link', { name: /Auftrag WO-2026-0009 · Termin/ })
      expect(link).toHaveAttribute('href', '/workshop/orders/wo-1')
    })

    it('shows the empty state for a stand without cases', () => {
      mockRows([])
      renderList()
      expect(screen.getByText(deVehicles.gewaehrleistungDue.empty)).toBeInTheDocument()
    })

    it('hides finished cases by default and asks the list for the chosen stand', () => {
      mockRows([baseRow('a')])
      renderList()
      expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenLastCalledWith(30, 'ACTIVE', expect.anything())

      fireEvent.change(screen.getByLabelText(deVehicles.followUp.filterAria), { target: { value: 'DONE' } })
      expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenLastCalledWith(30, 'DONE', expect.anything())
    })

    it('opens the follow-up dialog from the row without leaving the list', async () => {
      mockRows([baseRow('a')])
      renderList()
      fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))
      expect(await screen.findByRole('dialog')).toHaveTextContent(`${deVehicles.followUp.title} · W-a · 2020`)
      expect(screen.getByLabelText(deVehicles.followUp.note)).toBeInTheDocument()
    })
  })
})
