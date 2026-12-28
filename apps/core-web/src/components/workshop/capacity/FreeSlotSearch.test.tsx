import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as slotsApi from '@/api/workshop-free-slots'
import { deWorkshop } from '@/test/de-workshop'
import { SLOT_SEARCH_DEBOUNCE_MS } from '@/features/workshop/planner/useLiveSlotSearch'
import { FreeSlotSearch } from './FreeSlotSearch'

vi.mock('@/api/workshop-free-slots')

const t = deWorkshop.capacity.slots
const bays = [
  { id: 'bay-1', name: 'Bay 1' },
  { id: 'bay-2', name: 'Bay 2' },
]

function mockSlots(value: Partial<ReturnType<typeof slotsApi.useWorkshopFreeSlots>>) {
  vi.mocked(slotsApi.useWorkshopFreeSlots).mockReturnValue(
    value as ReturnType<typeof slotsApi.useWorkshopFreeSlots>,
  )
}

function renderSearch(url = '/workshop/capacity') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <FreeSlotSearch bays={bays} />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const SLOT = { bayId: 'bay-2', bayName: 'Bay 2', startAt: '2026-12-08T07:00:00.000Z', endAt: '2026-12-08T10:00:00.000Z' }

/** Searches 3 h and leaves fake timers running, so the pause before the next search is under test control. */
function searchThreeHours() {
  vi.useFakeTimers()
  mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 180, workdayMinutes: 570, slots: [SLOT] } })
  renderSearch()
  fireEvent.click(screen.getByRole('button', { name: t.search }))
  expect(screen.getByRole('link', { name: /08:00–11:00/ })).toBeVisible()
}

function typeHours(value: string) {
  fireEvent.change(screen.getByLabelText(t.hours), { target: { value } })
}

function pause() {
  act(() => vi.advanceTimersByTime(SLOT_SEARCH_DEBOUNCE_MS))
}

function lastSearch() {
  return vi.mocked(slotsApi.useWorkshopFreeSlots).mock.lastCall?.[0]
}

describe('FreeSlotSearch', () => {
  it('searches for the typed duration and links each slot to the prefilled planner sheet', () => {
    mockSlots({
      data: {
        timezone: 'Europe/Vienna',
        durationMinutes: 180,
        workdayMinutes: 570,
        slots: [{ bayId: 'bay-2', bayName: 'Bay 2', startAt: '2026-12-08T07:00:00.000Z', endAt: '2026-12-08T10:00:00.000Z' }],
      },
    })
    renderSearch()

    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))

    expect(slotsApi.useWorkshopFreeSlots).toHaveBeenLastCalledWith({
      durationMinutes: 180,
      fromDate: undefined,
      bayId: undefined,
      multiDay: true,
    })
    const link = screen.getByRole('link', { name: /08:00–11:00/ })
    const url = new URL(link.getAttribute('href') ?? '', 'https://app.test')
    expect(url.pathname).toBe('/workshop/planner')
    expect(url.searchParams.get('bayId')).toBe('bay-2')
    expect(url.searchParams.get('start')).toBe('2026-12-08T07:00:00.000Z')
    expect(link).toHaveTextContent('Bay 2')
  })

  it('accepts a decimal duration', () => {
    mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 150, workdayMinutes: 570, slots: [] } })
    renderSearch()
    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: '2.5' } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(slotsApi.useWorkshopFreeSlots).toHaveBeenLastCalledWith({
      durationMinutes: 150,
      fromDate: undefined,
      bayId: undefined,
      multiDay: true,
    })
  })

  it('rejects an invalid duration without searching', () => {
    mockSlots({})
    renderSearch()
    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(screen.getByRole('alert')).toHaveTextContent('0,25 bis 12 Stunden eingeben.')
    expect(slotsApi.useWorkshopFreeSlots).not.toHaveBeenCalled()
  })

  function search(hours: string) {
    renderSearch()
    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: hours } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))
  }

  const result = (durationMinutes: number, slots: Array<{ startAt: string; endAt: string }> = []) => ({
    data: {
      timezone: 'Europe/Vienna',
      durationMinutes,
      workdayMinutes: 570,
      slots: slots.map((slot) => ({ bayId: 'bay-1', bayName: 'Bay 1', ...slot })),
    },
  })

  it('shows a multi-day proposal with both days, linked to the prefilled planner sheet', () => {
    mockSlots(result(600, [{ startAt: '2026-12-07T06:30:00.000Z', endAt: '2026-12-08T07:00:00.000Z' }]))
    search('10')

    const link = screen.getByRole('link', { name: /7\. Dez.*07:30 bis .*8\. Dez.*08:00/ })
    expect(link).toHaveTextContent('Bay 1')
    const url = new URL(link.getAttribute('href') ?? '', 'https://app.test')
    expect(url.searchParams.get('start')).toBe('2026-12-07T06:30:00.000Z')
    expect(url.searchParams.get('end')).toBe('2026-12-08T07:00:00.000Z')
    expect(screen.getByText('Länger als ein Arbeitstag (9,5 h).')).toBeInTheDocument()
    expect(screen.queryByText(t.empty)).not.toBeInTheDocument()
  })

  it('says the work is longer than a day, not booked out, and links to a multi-day appointment', () => {
    mockSlots(result(600))
    search('10')

    expect(screen.getByText('Länger als ein Arbeitstag (9,5 h).')).toBeInTheDocument()
    expect(screen.queryByText(t.empty)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: t.planMultiDay })).toHaveAttribute('href', '/workshop/planner?action=create')
  })

  it('keeps the booked-out message for work that fits one day', () => {
    mockSlots(result(570))
    search('9.5')

    expect(screen.getByText(t.empty)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: t.planMultiDay })).not.toBeInTheDocument()
  })

  it('greys out an outdated multi-day proposal so it cannot be opened', () => {
    vi.useFakeTimers()
    mockSlots(result(600, [{ startAt: '2026-12-07T06:30:00.000Z', endAt: '2026-12-08T07:00:00.000Z' }]))
    search('10')
    typeHours('11')

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByTestId('free-slot-results').querySelector('[aria-disabled="true"]')).toHaveTextContent('Bay 1')
  })

  it('greys out old slots without a link and searches again after a pause when the duration changes', () => {
    searchThreeHours()
    typeHours('6')

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByTestId('free-slot-results').querySelector('[aria-disabled="true"]')).toHaveTextContent('Bay 2')
    expect(lastSearch()?.durationMinutes).toBe(180)

    pause()
    expect(lastSearch()?.durationMinutes).toBe(360)
    expect(screen.getByRole('link', { name: /Bay 2/ })).toBeVisible()
  })

  it('does not search before the first submit', () => {
    vi.useFakeTimers()
    mockSlots({})
    renderSearch()
    typeHours('6')
    pause()
    expect(slotsApi.useWorkshopFreeSlots).not.toHaveBeenCalled()
  })

  it('keeps the slots clickable when the duration is typed back before the pause ends', () => {
    searchThreeHours()
    typeHours('6')
    typeHours('3')
    expect(screen.getByRole('link', { name: /08:00–11:00/ })).toBeVisible()
  })

  it('shows the error and no slots when the duration turns invalid, and recovers', () => {
    searchThreeHours()
    typeHours('40')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()

    pause()
    expect(screen.getByRole('alert')).toHaveTextContent('0,25 bis 12 Stunden eingeben.')
    expect(screen.queryByTestId('free-slot-results')).not.toBeInTheDocument()

    typeHours('2')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    pause()
    expect(lastSearch()?.durationMinutes).toBe(120)
  })

  it('searches again when the from date changes and holds the old slots while the date is half typed', () => {
    searchThreeHours()
    const date = screen.getByLabelText(t.from)
    fireEvent.change(date, { target: { value: '15.0' } })
    pause()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()

    fireEvent.change(date, { target: { value: '15.03.2027' } })
    pause()
    expect(lastSearch()?.fromDate).toBe('2027-03-15')
    expect(screen.getByRole('link', { name: /Bay 2/ })).toBeVisible()
  })

  it('shows the duration error even while the from date is half typed', () => {
    searchThreeHours()
    fireEvent.change(screen.getByLabelText(t.from), { target: { value: '15.' } })
    typeHours('40')
    pause()
    expect(screen.getByRole('alert')).toHaveTextContent('0,25 bis 12 Stunden eingeben.')
    expect(screen.queryByTestId('free-slot-results')).not.toBeInTheDocument()
  })

  it('searches again for the chosen bay and for all bays', () => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
    searchThreeHours()

    for (const [option, bayId] of [['Bay 2', 'bay-2'], [t.anyBay, undefined]] as const) {
      fireEvent.pointerDown(screen.getByRole('combobox', { name: t.bay }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
      fireEvent.click(screen.getByRole('option', { name: option }))
      expect(screen.queryByRole('link')).not.toBeInTheDocument()

      pause()
      expect(lastSearch()?.bayId).toBe(bayId)
      expect(screen.getByRole('link', { name: /08:00–11:00/ })).toBeVisible()
    }
  })
})
