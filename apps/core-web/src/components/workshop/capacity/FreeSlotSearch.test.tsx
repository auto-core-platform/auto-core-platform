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
  mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 180, slots: [SLOT] } })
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
    })
    const link = screen.getByRole('link', { name: /08:00–11:00/ })
    const url = new URL(link.getAttribute('href') ?? '', 'https://app.test')
    expect(url.pathname).toBe('/workshop/planner')
    expect(url.searchParams.get('bayId')).toBe('bay-2')
    expect(url.searchParams.get('start')).toBe('2026-12-08T07:00:00.000Z')
    expect(link).toHaveTextContent('Bay 2')
  })

  it('accepts a decimal duration', () => {
    mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 150, slots: [] } })
    renderSearch()
    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: '2.5' } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(slotsApi.useWorkshopFreeSlots).toHaveBeenLastCalledWith({
      durationMinutes: 150,
      fromDate: undefined,
      bayId: undefined,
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
