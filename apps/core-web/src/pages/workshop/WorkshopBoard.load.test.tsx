import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkshopBoard from './WorkshopBoard'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')

vi.mock('@dnd-kit/core', () => ({
  DndContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DragOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  MouseSensor: function MouseSensor() {},
  TouchSensor: function TouchSensor() {},
  KeyboardSensor: function KeyboardSensor() {},
  useSensor: () => ({}),
  useSensors: () => [],
  useDroppable: () => ({ isOver: false, setNodeRef: () => {} }),
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null }),
}))
vi.mock('@dnd-kit/utilities', () => ({ CSS: { Translate: { toString: () => '' } } }))

const order = (id: string, mechanicId: string | null, plannedLaborHours: number) => ({
  id,
  orderNumber: `WO-${id}`,
  status: 'INTAKE',
  customer: null,
  vehicle: { id: `v-${id}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
  mechanicId,
  bayId: null,
  stagingLocationId: null,
  partsStatus: 'NO_PARTS',
  plannedLaborHours,
  tasks: [],
  createdAt: '2026-04-27T00:00:00.000Z',
  updatedAt: '2026-04-27T00:00:00.000Z',
})

function renderBoard(mechanics: unknown[], orders: unknown[]) {
  window.localStorage.setItem('workshop-board-view-mode', 'mechanic')
  ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    data: { mechanics, bays: [] },
    isLoading: false,
  })
  ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    data: { data: orders },
    isLoading: false,
  })
  ;(workshopApi.useAssignBoard as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync: vi.fn() })
  ;(workshopApi.workshopKeys as unknown as { boardActive: () => readonly string[] }).boardActive = () => ['b']
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <WorkshopBoard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopBoard column workload (AUT-1867)', () => {
  beforeEach(() => {
    accessMock.current = accessForRole('OWNER')
  })
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('WHEN a mechanic has planned work THEN the header shows planned / target hours and the card its hours', () => {
    renderBoard(
      [{ id: 'm1', name: 'Lukas', targetHoursToday: 7.7 }],
      [order('a', 'm1', 3), order('b', 'm1', 2.5)],
    )
    const load = screen.getByTestId('workload-meter-m1')
    expect(within(load).getByText('5,5 / 7,7 h')).toBeInTheDocument()
    expect(screen.queryByTestId('workload-overload-m1')).not.toBeInTheDocument()
    expect(screen.getByTestId('order-card-labor-hours-a')).toHaveTextContent('3 h Vorgabe')
  })

  it('WHEN planned hours exceed the target THEN the overload is shown as red text with the excess', () => {
    renderBoard([{ id: 'm1', name: 'Lukas', targetHoursToday: 7.7 }], [order('a', 'm1', 9)])
    expect(screen.getByTestId('workload-overload-m1')).toHaveTextContent('Überlast +1,3 h')
    expect(within(screen.getByTestId('workload-meter-m1')).getByText('9 / 7,7 h')).toHaveClass('text-destructive')
  })

  it('WHEN a mechanic has no orders THEN the header shows 0 hours of the target', () => {
    renderBoard([{ id: 'm2', name: 'Florian', targetHoursToday: 7.7 }], [])
    expect(within(screen.getByTestId('workload-meter-m2')).getByText('0 / 7,7 h')).toBeInTheDocument()
  })

  it('WHEN the mechanic has no known target THEN only the planned hours show and nothing is flagged', () => {
    renderBoard([{ id: 'm3', name: 'Grok', targetHoursToday: null }], [order('a', 'm3', 4)])
    expect(within(screen.getByTestId('workload-meter-m3')).getByText('4 h')).toBeInTheDocument()
    expect(screen.queryByTestId('workload-overload-m3')).not.toBeInTheDocument()
  })

  it('WHEN orders are unassigned THEN the unassigned column has no workload meter', () => {
    renderBoard([{ id: 'm1', name: 'Lukas', targetHoursToday: 7.7 }], [order('a', null, 2)])
    expect(screen.queryByTestId('workload-meter-unassigned')).not.toBeInTheDocument()
  })
})
