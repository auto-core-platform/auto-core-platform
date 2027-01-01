import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import GewaehrleistungDueList from './GewaehrleistungDueList'
import deCommon from '../../../../../locales/de/common.json'
import * as dueListApi from '@/api/gewaehrleistung-due-list'
import { deVehicles } from '@/test/de-vehicles'
import { accessForRole } from '@/access/test-access'

vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock('@/api/gewaehrleistung-due-list')
const mySites = vi.hoisted(() => ({
  data: [
    { id: 'site-wien', code: 'WIE', name: 'Wien', legalEntityId: 'le-1' },
    { id: 'site-graz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1' },
  ] as { id: string; code: string; name: string; legalEntityId: string }[],
}))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: mySites.data }) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }) }))
const access = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'DEMO' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(access.role) }))
const callReason = vi.hoisted(() => ({ mutateAsync: vi.fn(), toastError: vi.fn() }))
const followUp = vi.hoisted(() => ({ mutateAsync: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: callReason.toastError } }))
vi.mock('@/api/follow-up', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/follow-up')>()),
  useFollowUpHistory: () => ({ data: { data: [] }, isLoading: false, isError: false }),
  useRecordFollowUp: () => ({ mutateAsync: followUp.mutateAsync, isPending: false }),
  useRecordCallReason: () => ({ mutateAsync: callReason.mutateAsync, isPending: false }),
}))

afterEach(() => {
  access.role = 'SALES'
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
    expect(screen.getByText('AB-0')).toBeInTheDocument()
    expect(screen.getAllByText('Example Car · 2020')[0]).toBeInTheDocument()
  })

  it('reads the due window from ?days= and falls back to 30 for invalid values', () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)
    const view = (url: string) => (
      <MemoryRouter initialEntries={[url]}>
        <GewaehrleistungDueList />
      </MemoryRouter>
    )
    const { unmount } = render(view('/vehicles/gewaehrleistung-due?days=90'))
    expect(screen.getByLabelText('Zeitraum')).toHaveValue('90')
    unmount()
    render(view('/vehicles/gewaehrleistung-due?days=45'))
    expect(screen.getByLabelText('Zeitraum')).toHaveValue('30')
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
      stand: 'OPEN',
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

    it('offers "Wiedervorlage fällig" and drops the period choice for it (AUT-3672)', () => {
      mockRows([])
      renderList()
      const select = screen.getByLabelText(deVehicles.followUp.filterAria)
      fireEvent.change(select, { target: { value: 'FOLLOW_UP_DUE' } })
      expect(screen.getByRole('option', { name: deVehicles.followUp.filter.FOLLOW_UP_DUE })).toBeInTheDocument()
      expect(vi.mocked(dueListApi.useGewaehrleistungDueListState).mock.calls.at(-1)?.[1]).toBe('FOLLOW_UP_DUE')
      expect(screen.queryByLabelText(deVehicles.gewaehrleistungDue.windowAria)).not.toBeInTheDocument()
      expect(screen.getByText(deVehicles.gewaehrleistungDue.emptyFollowUpDue)).toBeInTheDocument()
    })

    it('lists a case waiting for its day after the others until that day (AUT-3672)', () => {
      const dated = (id: string, days: number) => ({
        ...baseRow(id),
        stand: 'IN_PROGRESS',
        follow_up: { ...entry('NO_ANSWER', 'IN_PROGRESS'), follow_up_on: followUpInDays(days) },
      })
      mockRows([dated('later', 7), dated('today', 0), baseRow('none')])
      renderList()
      const plates = screen.getAllByText(/^W-(later|today|none)$/).map((node) => node.textContent)
      expect(plates).toEqual(['W-today', 'W-none', 'W-later'])
    })

    it('shows open, in progress and the work order with a link per case', () => {
      mockRows([
        baseRow('a'),
        {
          ...baseRow('b'),
          stand: 'IN_PROGRESS',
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
      expect(screen.getByText(/Wiedervorlage/, { selector: 'p' })).toBeInTheDocument()
      const link = screen.getByRole('link', { name: /Auftrag WO-2026-0009 · Termin/ })
      expect(link).toHaveAttribute('href', '/workshop/orders/wo-1')
    })

    const entry = (outcome: string, status: string) => ({
      id: `fu-${outcome}`,
      outcome,
      status,
      note: null,
      follow_up_on: null,
      actor_name: null,
      created_at: '2026-12-08T09:00:00.000Z',
      is_current: true,
    })

    it('flags an agreed appointment that is not booked (AUT-3663)', () => {
      mockRows([{ ...baseRow('a'), stand: 'IN_PROGRESS', follow_up: entry('APPOINTMENT_BOOKED', 'IN_PROGRESS') }])
      renderList()
      expect(screen.getByText(deVehicles.followUp.stand.IN_PROGRESS, { selector: 'span' })).toBeInTheDocument()
      expect(screen.getByText(deVehicles.followUp.appointmentMissing)).toBeInTheDocument()
    })

    it('names a case closed by its appointment, and a declined one stays finished (AUT-3663)', () => {
      mockRows([
        { ...baseRow('a'), stand: 'DONE' },
        { ...baseRow('b'), stand: 'DONE', follow_up: entry('DECLINED', 'DONE') },
      ])
      renderList()
      expect(screen.getByText(deVehicles.followUp.stand.BOOKED, { selector: 'span' })).toBeInTheDocument()
      expect(screen.getByText(deVehicles.followUp.stand.DONE, { selector: 'span' })).toBeInTheDocument()
      expect(screen.queryByText(deVehicles.followUp.appointmentMissing)).not.toBeInTheDocument()
    })

    it('WHEN the note or stand text of a phone card is tapped THEN the vehicle opens (AUT-2770)', () => {
      const width = window.innerWidth
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
      mockRows([
        {
          ...baseRow('a'),
          stand: 'IN_PROGRESS',
          follow_up: {
            id: 'fu-1',
            outcome: 'NO_ANSWER',
            status: 'IN_PROGRESS',
            note: 'Mailbox besprochen',
            follow_up_on: null,
            actor_name: 'Eva Berger',
            created_at: '2026-12-08T09:00:00.000Z',
            is_current: true,
          },
        },
      ])
      try {
        for (const text of ['Mailbox besprochen', deVehicles.followUp.stand.IN_PROGRESS]) {
          render(
            <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
              <Routes>
                <Route path="/vehicles/gewaehrleistung-due" element={<GewaehrleistungDueList />} />
                <Route path="/vehicles/vehicle-a" element={<p>vehicle opened</p>} />
              </Routes>
            </MemoryRouter>,
          )
          fireEvent.click(within(screen.getByRole('listitem')).getByText(text))
          expect(screen.getByText('vehicle opened')).toBeInTheDocument()
          cleanup()
        }
      } finally {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      }
    })

    it('shows the empty state for a stand without cases', () => {
      mockRows([])
      renderList()
      expect(screen.getByText(deVehicles.gewaehrleistungDue.empty)).toBeInTheDocument()
    })

    it('hides finished cases by default and asks the list for the chosen stand', () => {
      mockRows([baseRow('a')])
      renderList()
      expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenLastCalledWith(30, 'ACTIVE', expect.anything(), undefined)

      fireEvent.change(screen.getByLabelText(deVehicles.followUp.filterAria), { target: { value: 'DONE' } })
      expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenLastCalledWith(30, 'DONE', expect.anything(), undefined)
    })

    it('opens the follow-up dialog from the row without leaving the list', async () => {
      mockRows([baseRow('a')])
      renderList()
      fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))
      expect(await screen.findByRole('dialog')).toHaveTextContent(`${deVehicles.followUp.title} · W-a · Example Car · 2020`)
      expect(screen.getByLabelText(deVehicles.followUp.note)).toBeInTheDocument()
    })
  })

  it('shows tel and mailto links, links the customer and marks a missing call consent grey', () => {
    const row = (id: string, consent: boolean) => ({
      id,
      sale_number: `V-${id}`,
      customer_id: `cust-${id}`,
      phone_consent_allowed: consent,
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2026-12-26',
      presumption_ends_on: null,
      customer: {
        id: `cust-${id}`,
        first_name: 'Andrea',
        last_name: `Steiner ${id}`,
        company_name: null,
        phone: `+43 660 000${id}`,
        email: `a${id}@example.test`,
      },
      vehicle: { id: `vehicle-${id}`, plate: `AB-${id}`, make: 'Example', model: 'Car', year: 2020 },
    })
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [row('1', true), row('2', false)],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByRole('link', { name: 'Andrea Steiner 1' })).toHaveAttribute('href', '/customers/cust-1')
    expect(screen.getByRole('link', { name: /\+43 660 0001/ })).toHaveAttribute('href', 'tel:+43 660 0001')
    expect(screen.getByRole('link', { name: /a1@example.test/ })).toHaveAttribute('href', 'mailto:a1@example.test')
    expect(screen.getByText('+43 660 0002')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /\+43 660 0002/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('customer-no-consent-badge')).toHaveTextContent(deVehicles.pickerlDue.noConsentBadge)
    expect(screen.queryByTestId('customer-no-call-badge')).not.toBeInTheDocument()
    expect(screen.getByText('V-1')).toBeInTheDocument()
  })
})

describe('GewaehrleistungDueList Restlaufzeit (AUT-1771)', () => {
  it('shows the Restlaufzeit, marks an expired Vermutungsfrist and the default sort', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T12:00:00Z') })
    const row = (id: string, ends: string, presumption: string) => ({
      id,
      handed_over_at: '2025-12-06T00:00:00.000Z',
      gewaehrleistung_ends_on: ends,
      presumption_ends_on: presumption,
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '' },
      vehicle: { id: `v-${id}`, plate: `AB-${id}`, make: 'Example', model: 'Car', year: 2020 },
    })
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [row('1', '2026-12-06', '2025-12-16'), row('2', '2027-01-20', '2027-06-01')],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )
    vi.useRealTimers()

    expect(screen.getByText('Restlaufzeit')).toBeInTheDocument()
    expect(screen.getByText('heute')).toBeInTheDocument()
    expect(screen.getByText('in 45 Tagen')).toBeInTheDocument()
    expect(screen.getAllByText('abgelaufen')).toHaveLength(1)
    expect(dueListApi.useGewaehrleistungDueListState).toHaveBeenCalledWith(
      30,
      'ACTIVE',
      expect.objectContaining({ sortField: 'warrantyEnds', sortDirection: 'asc' }),
      undefined,
    )
  })
})

describe('GewaehrleistungDueList row names (AUT-1772)', () => {
  it('names plate-less rows by make and model so links stay distinguishable', () => {
    const base = {
      handed_over_at: '2026-08-01T00:00:00.000Z',
      gewaehrleistung_ends_on: '2026-10-15',
      presumption_ends_on: null,
      customer: { company_name: 'Example GmbH', first_name: '', last_name: '', phone: null },
    }
    const rows = [
      { ...base, id: 'a', vehicle: { id: 'v-a', plate: null, make: 'Peugeot', model: '3008', year: 2019 } },
      { ...base, id: 'b', vehicle: { id: 'v-b', plate: null, make: 'Opel', model: 'Astra', year: 2018 } },
    ]
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getAllByRole('link', { name: 'Fahrzeug k. A. Peugeot 3008 · 2019' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: 'Fahrzeug k. A. Opel Astra · 2018' }).length).toBeGreaterThan(0)
  })
})

describe('GewaehrleistungDueList load error (AUT-1774)', () => {
  it('shows the load error with a retry and no empty state when the list fails', () => {
    const refetch = vi.fn()
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [],
      isLoading: false,
      isError: true,
      hasUsableData: false,
      refetch,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(deCommon.dataTable.loading.loadFailed)
    expect(screen.queryByText(deVehicles.gewaehrleistungDue.empty)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})

describe('GewaehrleistungDueList site scope (AUT-1781)', () => {
  const emptyState = {
    infinite: false,
    rows: [],
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>

  const renderList = () =>
    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

  it('names the active site in the page header and asks for the active site by default', () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue(emptyState)
    renderList()
    expect(screen.getByText(/Standort: Wien/)).toBeInTheDocument()
    expect(vi.mocked(dueListApi.useGewaehrleistungDueListState).mock.calls.at(-1)?.[3]).toBeUndefined()
    expect(screen.queryByRole('columnheader', { name: 'Standort' })).not.toBeInTheDocument()
  })

  it('shows all sites with a site column when "Alle Standorte" is chosen', async () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      ...emptyState,
      rows: [
        {
          id: 'sale-graz',
          sale_number: 'V-1',
          site: { id: 'site-graz', name: 'Graz' },
          handed_over_at: null,
          gewaehrleistung_ends_on: '2026-12-26',
          presumption_ends_on: null,
          customer: { company_name: null, first_name: 'Anna', last_name: 'Alpin' },
          vehicle: { id: 'veh-1', plate: 'G-GW20', make: 'Seat', model: 'Leon', year: 2022 },
        },
      ],
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)
    renderList()
    fireEvent.change(screen.getByLabelText('Standort'), { target: { value: 'ALL' } })

    await waitFor(() => expect(screen.getByText(/Standort: Alle Standorte/)).toBeInTheDocument())
    expect(vi.mocked(dueListApi.useGewaehrleistungDueListState).mock.calls.at(-1)?.[3]).toBe('ALL')
    expect(screen.getByRole('columnheader', { name: 'Standort' })).toBeInTheDocument()
    const grazRow = screen.getByText('G-GW20').closest('tr')
    expect(grazRow).not.toBeNull()
    expect(within(grazRow as HTMLElement).getByText('Graz')).toBeInTheDocument()
  })

  it('offers no site filter to a user with one site', () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue(emptyState)
    mySites.data = [mySites.data[0]]
    try {
      renderList()
      expect(screen.queryByLabelText('Standort')).not.toBeInTheDocument()
      expect(screen.getByText(/Standort: Wien/)).toBeInTheDocument()
    } finally {
      mySites.data = [
        mySites.data[0],
        { id: 'site-graz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1' },
      ]
    }
  })
})

describe('row actions (AUT-1768)', () => {
  const row = (id: string, customer: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    id,
    customer_id: 'cust-1',
    handed_over_at: '2026-08-01T00:00:00.000Z',
    gewaehrleistung_ends_on: '2026-12-16',
    presumption_ends_on: null,
    phone_consent_allowed: true,
    customer: { company_name: 'Example GmbH', first_name: '', last_name: '', ...customer },
    vehicle: { id: `vehicle-${id}`, plate: `W-${id}`, make: 'Example', model: 'Car', year: 2020 },
    follow_up: null,
    work_order: null,
    ...extra,
  })
  const renderRows = (rows: unknown[]) => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)
    return render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )
  }
  const openMenu = async () => {
    const trigger = (await screen.findAllByRole('button', { name: /Aktionen für/ }))[0]
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  }

  it('offers plan, call and open customer for a row with phone', async () => {
    renderRows([row('a', { phone: '+43 1 234' })])
    await openMenu()
    expect(await screen.findByRole('menuitem', { name: 'Termin planen' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Anrufen' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Kunde öffnen' })).toBeInTheDocument()
  })

  it.each([
    { name: 'no phone number', customer: { phone: '' }, extra: {} },
    { name: 'no phone consent', customer: { phone: '+43 1 234' }, extra: { phone_consent_allowed: false } },
  ])('hides call with $name', async ({ customer, extra }) => {
    renderRows([row('a', customer, extra)])
    await openMenu()
    await screen.findByRole('menuitem', { name: 'Termin planen' })
    expect(screen.queryByRole('menuitem', { name: 'Anrufen' })).not.toBeInTheDocument()
  })

  it('marks a blocked customer in the list and in the follow-up dialog (AUT-3681)', async () => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [
        {
          id: 'sale-1',
          handed_over_at: '2026-08-01T00:00:00.000Z',
          gewaehrleistung_ends_on: '2026-10-15',
          presumption_ends_on: null,
          phone_consent_allowed: false,
          customer_hint: { block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: true },
          customer: { company_name: 'Example GmbH', phone: '+43660111', email: 'x@example.test' },
          vehicle: { id: 'vehicle-1', plate: 'AB-1', make: 'Example', model: 'Car', year: 2020 },
        },
      ],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)

    render(
      <MemoryRouter>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )

    expect(screen.getAllByText('Zahlungsausfall').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Nicht kontaktieren').length).toBeGreaterThan(0)
    expect(document.querySelector('a[href^="mailto:"], a[href^="tel:"]')).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: deVehicles.followUp.title })[0])
    const dialog = await screen.findByRole('dialog')
    within(dialog).getByText('Zahlungsausfall')
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
  })

  it('names customer, contact person, phone and deadline in the Nachfassen dialog (AUT-3693)', async () => {
    renderRows([row('a', { type: 'COMPANY', first_name: 'Anna', last_name: 'Alpin', phone: '+43 1 234' })])
    fireEvent.click((await screen.findAllByRole('button', { name: /Nachfassen/ }))[0])
    const summary = within(await screen.findByTestId('due-case-summary'))
    expect(summary.getByText('Example GmbH')).toBeInTheDocument()
    expect(summary.getByText('Anna Alpin')).toBeInTheDocument()
    expect(summary.getByRole('link', { name: '+43 1 234' })).toHaveAttribute('href', 'tel:+431234')
    expect(summary.getByText(deVehicles.gewaehrleistungDue.columns.warrantyEnds)).toBeInTheDocument()
    expect(summary.getByText('16.12.2026')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: /W-a/ })).toBeInTheDocument()
  })
})

describe('GewaehrleistungDueList calls without consent (AUT-3688)', () => {
  const PHONE = '+43 660 1234'
  const show = (phoneContact: 'GRANTED' | 'UNKNOWN' | 'BLOCKED', banned = false, further_phones: object[] = []) => {
    vi.mocked(dueListApi.useGewaehrleistungDueListState).mockReturnValue({
      infinite: false,
      rows: [
        {
          id: 'sale-1',
          phone_consent_allowed: phoneContact === 'GRANTED',
          phone_contact: phoneContact,
          customer_hint: banned ? { block_level: 'NONE', block_reason: null, do_not_contact: true } : null,
          handed_over_at: '2026-08-01T00:00:00.000Z',
          gewaehrleistung_ends_on: '2027-01-15',
          presumption_ends_on: null,
          customer: { company_name: 'Example GmbH', first_name: '', last_name: '', phone: PHONE, further_phones },
          vehicle: { id: 'vehicle-1', plate: 'W-1', make: 'Example', model: 'Car', year: 2020 },
        },
      ],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof dueListApi.useGewaehrleistungDueListState>)
    render(
      <MemoryRouter initialEntries={['/vehicles/gewaehrleistung-due']}>
        <GewaehrleistungDueList />
      </MemoryRouter>,
    )
  }
  const link = () => screen.queryByRole('link', { name: PHONE })
  const chooseButton = () => screen.queryByRole('button', { name: deVehicles.callReason.action })
  const chooseReason = async (label: string) => {
    fireEvent.click(chooseButton()!)
    fireEvent.click(screen.getByRole('combobox', { name: deVehicles.callReason.label }))
    fireEvent.click(await screen.findByRole('option', { name: label }))
  }

  it('shows the number as a tel: link with consent and asks for nothing', () => {
    show('GRANTED')
    expect(link()).toHaveAttribute('href', `tel:${PHONE}`)
    expect(chooseButton()).not.toBeInTheDocument()
  })

  it.each([
    ['UNKNOWN', 'customer-no-consent-badge', deVehicles.pickerlDue.noConsentBadge],
    ['BLOCKED', 'customer-no-call-badge', deVehicles.customerContact.noCall],
  ] as const)('%s: no link until a reason is stored', async (state, testId, words) => {
    callReason.mutateAsync.mockResolvedValue({})
    show(state)
    expect(screen.getByTestId(testId)).toHaveTextContent(words)
    expect(link()).not.toBeInTheDocument()

    await chooseReason(deVehicles.callReason.reasons.SAFETY_RECALL)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(link()).toHaveAttribute('href', `tel:${PHONE}`))
    expect(callReason.mutateAsync).toHaveBeenCalledWith({ sale_id: 'sale-1', reason: 'SAFETY_RECALL' })
    expect(screen.getByText(deVehicles.callReason.reasons.SAFETY_RECALL)).toBeInTheDocument()
    expect(screen.getByTestId(testId)).toHaveTextContent(words)
  })

  it.each([
    ['UNKNOWN', true],
    ['GRANTED', false],
  ] as const)('%s: a further number is a call link only after a stored reason (AUT-4905)', async (state, asksReason) => {
    callReason.mutateAsync.mockResolvedValue({})
    show(state, false, [{ phone: '0316 555123', kind: 'WORK', note: null }])
    const openOthers = () => {
      fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))
      return within(screen.getByRole('dialog', { name: deCommon.customerPhones.others }))
    }
    expect(openOthers().getByText('0316 555123')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /0316 555123/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))
    if (!asksReason) return

    await chooseReason(deVehicles.callReason.reasons.SAFETY_RECALL)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(link()).toBeInTheDocument())
    expect(openOthers().getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('links a banned customer only after a reason, without a second phone badge (AUT-3681)', async () => {
    callReason.mutateAsync.mockResolvedValue({})
    show('GRANTED', true)
    expect(screen.getByText(deVehicles.customerContact.doNotContact)).toBeInTheDocument()
    expect(link()).not.toBeInTheDocument()
    expect(screen.queryByTestId('customer-no-call-badge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('customer-no-consent-badge')).not.toBeInTheDocument()

    await chooseReason(deVehicles.callReason.reasons.SAFETY_RECALL)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(link()).toHaveAttribute('href', `tel:${PHONE}`))
  })

  it.each([
    [true, 'no grant', 0],
    [false, 'the grant', 1],
  ])('"Nachfassen" with a contact ban %s offers %s and saves the result', async (banned, _words, boxes) => {
    followUp.mutateAsync.mockResolvedValue({})
    show('UNKNOWN', banned)
    fireEvent.click(screen.getByRole('button', { name: deVehicles.followUp.action }))
    const grant = deVehicles.pickerlDue.contactDialog.grantConsent
    expect(screen.queryAllByRole('checkbox', { name: grant })).toHaveLength(boxes)

    fireEvent.click(screen.getByRole('combobox', { name: deVehicles.followUp.outcome }))
    fireEvent.click(await screen.findByRole('option', { name: deVehicles.followUp.outcomes.REACHED }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(followUp.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'REACHED' })))
    expect(followUp.mutateAsync.mock.calls.at(-1)?.[0]).not.toHaveProperty('grant_phone_consent')
  })

  it('offers exactly the three allowed reasons and needs one before saving', async () => {
    show('UNKNOWN')
    fireEvent.click(chooseButton()!)
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deVehicles.callReason.required)
    fireEvent.click(screen.getByRole('combobox', { name: deVehicles.callReason.label }))
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(
      Object.values(deVehicles.callReason.reasons),
    )
  })

  it('keeps the number locked and says so when storing fails', async () => {
    callReason.mutateAsync.mockRejectedValue(new Error('x'))
    show('UNKNOWN')
    await chooseReason(deVehicles.callReason.reasons.DEFECT_OR_OPEN_ORDER)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(callReason.toastError).toHaveBeenCalledWith(deVehicles.callReason.saveError))
    expect(link()).not.toBeInTheDocument()
  })

  it('offers no reason button without write access', () => {
    access.role = 'ACCOUNTING'
    show('UNKNOWN')
    expect(chooseButton()).not.toBeInTheDocument()
    expect(link()).not.toBeInTheDocument()
  })
})
