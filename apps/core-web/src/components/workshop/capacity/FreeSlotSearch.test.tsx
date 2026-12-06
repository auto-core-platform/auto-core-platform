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

  it('shows the empty state when no slot is free', () => {
    mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 180, slots: [] } })
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(screen.getByText(t.empty)).toBeInTheDocument()
  })

  it('shows an alert when the search fails', () => {
    mockSlots({ isError: true })
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(screen.getByRole('alert')).toHaveTextContent(t.error)
  })

  it('rejects an invalid duration without searching', () => {
    mockSlots({})
    renderSearch()
    fireEvent.change(screen.getByLabelText(t.hours), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: t.search }))
    expect(screen.getByRole('alert')).toHaveTextContent(t.invalidHours)
    expect(slotsApi.useWorkshopFreeSlots).not.toHaveBeenCalled()
  })

  it('runs the search from the Cmd+K link', () => {
    mockSlots({ data: { timezone: 'Europe/Vienna', durationMinutes: 150, slots: [] } })
    renderSearch('/workshop/capacity?action=find-slot&hours=2.5')
    expect(screen.getByLabelText(t.hours)).toHaveValue(2.5)
    expect(slotsApi.useWorkshopFreeSlots).toHaveBeenLastCalledWith({
      durationMinutes: 150,
      fromDate: undefined,
      bayId: undefined,
    })
  })
})
