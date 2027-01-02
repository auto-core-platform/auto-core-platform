import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { useWorkshopFreeSlots, type FreeSlotSearch } from '@/api/workshop-free-slots'
import { accessForRole } from '@/access/test-access'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerCreateSheet, type PlannerCreatePrefill } from './PlannerCreateSheet'

vi.mock('@/api/workshop')
vi.mock('@/api/workshop-free-slots', () => ({ useWorkshopFreeSlots: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))

const copy = deWorkshop.planner.createSheet
const NOW = new Date('2026-12-01T08:00:00.000Z')
const VIEW_DATE = '2027-01-14'
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday, isClosed: false, openTime: '08:00', closeTime: '17:00', breakStart: '12:00', breakEnd: '13:00',
}))
const slot = (day: string) => ({
  bayId: 'bay-1', bayName: 'Bühne 1', startAt: `${day}T07:00:00.000Z`, endAt: `${day}T10:00:00.000Z`,
})
const three = ['2027-01-14', '2027-01-15', '2027-01-18'].map(slot)

const refetch = vi.fn()
function answer(patch: { slots?: typeof three; isError?: boolean } = { slots: three }) {
  vi.mocked(useWorkshopFreeSlots).mockImplementation((search: FreeSlotSearch | null) => ({
    data: search && patch.slots ? { timezone: 'Europe/Vienna', slots: patch.slots } : undefined,
    isError: Boolean(search && patch.isError),
    isFetching: false,
    refetch,
  }) as never)
}

const lastSearch = () => vi.mocked(useWorkshopFreeSlots).mock.calls.map(([search]) => search).filter(Boolean).at(-1)

function renderSheet(viewDate = VIEW_DATE, prefill: PlannerCreatePrefill | null = null) {
  const sheet = (open: boolean) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/workshop/planner?date=${viewDate}`]}>
        <PlannerCreateSheet
          open={open}
          onOpenChange={vi.fn()}
          prefill={prefill}
          bays={[{ id: 'bay-1', name: 'Bühne 1' }]}
          timezone="Europe/Vienna"
          openings={OPENINGS}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(sheet(true))
  return { setOpen: (open: boolean) => view.rerender(sheet(open)) }
}

const field = (id: string) => document.getElementById(id) as HTMLInputElement
const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } })
const hours = (count: number) => copy.durationHours.replace('{{hours}}', String(count))
const suggestions = () => screen.getByTestId('planner-slot-suggestions')

describe('PlannerCreateSheet next free times (AUT-4131)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    vi.mocked(useWorkshopFreeSlots).mockReset()
    refetch.mockReset()
    answer()
    vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: undefined, isError: false } as never)
    // The automatic mock returns no query key, and a query without a key renders without end.
    vi.mocked(workshopApi.workshopKeys.planner).mockImplementation((from, to) => ['workshop', 'planner', from, to] as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({ data: { mechanics: [], bays: [] } } as never)
    for (const hook of [workshopApi.useWorkshopOrder, workshopApi.useWorkshopOrders, workshopApi.useWorkshopSearch, workshopApi.useWorkshopPlanner]) {
      vi.mocked(hook).mockReturnValue({ data: undefined, isLoading: false } as never)
    }
    for (const hook of [workshopApi.useCreateWorkshopOrder, workshopApi.useAssignBoard, workshopApi.useUpdateWorkshopOrder]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    }
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('WHEN the sheet opens blank THEN the date fields show the viewed day and nothing is searched yet', () => {
    renderSheet()

    expect(field('planner-start').value).toBe('14.01.2027')
    expect(field('planner-end').value).toBe('14.01.2027')
    expect(screen.queryByTestId('planner-slot-suggestions')).not.toBeInTheDocument()
    expect(lastSearch()).toBeUndefined()
  })

  it('WHEN 3 h is picked without a date THEN three free times from the viewed day are offered', () => {
    renderSheet()

    pick(hours(3))

    expect(screen.getByRole('button', { name: hours(3) })).toHaveAttribute('aria-pressed', 'true')
    expect(lastSearch()).toEqual({ durationMinutes: 180, fromDate: VIEW_DATE, limit: 3, multiDay: true })
    expect(within(suggestions()).getAllByRole('button')).toHaveLength(3)
  })

  it('WHEN the first free time is clicked THEN bay, date and time are filled', () => {
    renderSheet()
    pick(hours(3))

    fireEvent.click(within(suggestions()).getAllByRole('button')[0])

    expect(field('planner-start').value).toBe('14.01.2027')
    expect(field('planner-start-time').value).toBe('08:00')
    expect(field('planner-end-time').value).toBe('11:00')
    expect(screen.queryByText(copy.selectBay)).not.toBeInTheDocument()
    expect(within(suggestions()).getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true')
  })

  it('WHEN the sheet is closed after a free time was clicked THEN it asks before dropping it', () => {
    renderSheet()
    pick(hours(3))
    fireEvent.click(within(suggestions()).getAllByRole('button')[0])

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('WHEN a start time is typed after the duration THEN the end follows on the viewed day', () => {
    renderSheet()
    pick(hours(2))

    fireEvent.change(field('planner-start-time'), { target: { value: '09:00' } })
    fireEvent.blur(field('planner-start-time'))

    expect(field('planner-end-time').value).toBe('11:00')
  })

  it('WHEN the whole day is picked without a date THEN the working day without the break is searched', () => {
    renderSheet()

    pick(copy.durationDay)

    expect(lastSearch()).toMatchObject({ durationMinutes: 480 })
  })

  it('WHEN the sheet is closed and opened again THEN no duration is picked', () => {
    const { setOpen } = renderSheet()
    pick(hours(3))

    setOpen(false)
    setOpen(true)

    expect(screen.queryByTestId('planner-slot-suggestions')).not.toBeInTheDocument()
  })

  it('WHEN the viewed day is in the past THEN the search and the date start today', () => {
    renderSheet('2026-11-02')
    pick(hours(1))

    const today = formatLocalDate(NOW, 'Europe/Vienna')
    expect(lastSearch()).toMatchObject({ fromDate: today })
    expect(field('planner-start').value).toBe('01.12.2026')
  })

  it('WHEN no time is free THEN the sheet says so', () => {
    answer({ slots: [] })
    renderSheet()

    pick(hours(4))

    expect(suggestions()).toHaveTextContent(copy.suggestions.empty)
  })

  it('WHEN the search fails THEN the sheet says so and can search again', () => {
    answer({ isError: true })
    renderSheet()
    pick(hours(4))

    expect(suggestions()).toHaveTextContent(copy.suggestions.error)
    pick(copy.suggestions.retry)

    expect(refetch).toHaveBeenCalledOnce()
  })

  const retypeStartTime = () => {
    type('planner-start-time', '')
    expect(field('planner-start').value).toBe('18.01.2027')
    type('planner-start-time', '09:00')
    expect(field('planner-start').value).toBe('18.01.2027')
    expect(field('planner-end').value).toBe('18.01.2027')
  }

  it('WHEN the start time of a free time on another day is cleared and retyped THEN the day is unchanged', () => {
    renderSheet()
    pick(hours(3))
    fireEvent.click(within(suggestions()).getAllByRole('button')[2])

    retypeStartTime()
  })

  it('WHEN the start time of a clicked cell on another day is cleared and retyped THEN the day is unchanged', () => {
    renderSheet(VIEW_DATE, { bayId: 'bay-1', scheduledStartAt: slot('2027-01-18').startAt, scheduledEndAt: slot('2027-01-18').endAt })

    retypeStartTime()
  })

  it.each([
    ['preset', () => {}],
    ['chosen', () => type('planner-start', '18.01.2027')],
  ])('WHEN the %s date is cleared and a time typed THEN no hidden date is used', (_name, choose) => {
    renderSheet()
    choose()
    type('planner-start', '')

    type('planner-start-time', '09:00')

    expect(field('planner-start').value).toBe('')
    expect(screen.getAllByRole('button', { name: copy.createButton })[0]).toBeDisabled()
    // Entering the date afterwards takes the default time: the typed time was never stored on another day.
    type('planner-start', '20.01.2027')
    expect(field('planner-start-time').value).toBe('08:00')
  })
})
