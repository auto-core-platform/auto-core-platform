import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as slotsApi from '@/api/workshop-free-slots'
import { deWorkshop } from '@/test/de-workshop'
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
})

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
})
