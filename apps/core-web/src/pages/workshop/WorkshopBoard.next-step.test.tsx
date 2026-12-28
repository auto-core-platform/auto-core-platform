import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import * as React from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import * as workshopApi from '@/api/workshop'
import { i18n } from '@/lib/i18n'
import WorkshopBoard from './WorkshopBoard'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
const changeTaskStatus = vi.hoisted(() => vi.fn())
const dnd = vi.hoisted(() => ({
  onDragStart: null as null | ((event: { active: { id: string } }) => void),
  onDragEnd: null as null | ((event: { active: { id: string }; over: { id: string } }) => void),
  draggable: new Set<string>(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock('@/features/actions/use-change-task-status', () => ({ useChangeTaskStatus: () => changeTaskStatus }))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: (props: { scheduledOrderId: string; initialVehicleId: string }) => (
    <div data-testid="intake-dialog">{`${props.scheduledOrderId}|${props.initialVehicleId}`}</div>
  ),
}))
vi.mock('@dnd-kit/core', () => ({
  DndContext: (props: { children: React.ReactNode; onDragStart: never; onDragEnd: never }) => {
    dnd.onDragStart = props.onDragStart
    dnd.onDragEnd = props.onDragEnd
    return <>{props.children}</>
  },
  DragOverlay: () => null,
  MeasuringStrategy: { Always: 'always' },
  pointerWithin: () => [],
  rectIntersection: () => [],
  MouseSensor: function MouseSensor() {},
  TouchSensor: function TouchSensor() {},
  KeyboardSensor: function KeyboardSensor() {},
  useSensor: () => ({}),
  useSensors: () => [],
  useDroppable: () => ({ isOver: false, setNodeRef: () => {} }),
  useDraggable: ({ id }: { id: string }) => {
    dnd.draggable.add(id)
    return { attributes: {}, listeners: {}, setNodeRef: () => {}, setActivatorNodeRef: () => {} }
  },
}))

const boardOrder = (id: string, status: string, nextStep: unknown, extra: object = {}) => ({
  id,
  orderNumber: `WO-${id}`,
  status,
  customer: null,
  vehicle: { id: `vehicle-${id}`, make: 'Skoda', model: 'Fabia', year: 2020, plate: 'W-1' },
  mechanicId: null,
  bayId: null,
  stagingLocationId: null,
  partsStatus: 'NO_PARTS',
  tasks: [],
  nextStep,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...extra,
})

const ORDERS = [
  boardOrder('planned', 'SCHEDULED', { kind: 'ACCEPT', taskId: null, blockedReason: null, openTaskCount: 0 }),
  boardOrder('last', 'IN_PROGRESS', { kind: 'FINISH', taskId: 'task-1', blockedReason: null, openTaskCount: 1 }),
  boardOrder('open', 'IN_PROGRESS', { kind: 'FINISH', taskId: null, blockedReason: 'OPEN_TASKS', openTaskCount: 2 }),
]

const loadedOrder = vi.fn()

function renderBoard(view: 'mechanic' | 'status') {
  window.localStorage.setItem('workshop-board-view-mode', view)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <WorkshopBoard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Radix opens a dropdown on Enter, as a keyboard user does. */
const openStepMenu = (orderId: string) =>
  fireEvent.keyDown(screen.getByTestId(`order-card-step-${orderId}`), { key: 'Enter' })

const settle = () => act(async () => {})

describe('WorkshopBoard status steps (AUT-3757)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
    vi.clearAllMocks()
    window.localStorage.clear()
    dnd.draggable.clear()
    accessMock.current = accessForRole('OWNER')
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({
      data: { mechanics: [{ id: 'mech-1', name: 'Alex' }], bays: [] },
      isLoading: false,
    } as never)
    vi.mocked(workshopApi.useBoardActive).mockReturnValue({ data: { data: ORDERS }, isLoading: false } as never)
    vi.mocked(workshopApi.useAssignBoard).mockReturnValue({ mutateAsync: vi.fn() } as never)
    vi.mocked(workshopApi.workshopOrderDetailQueryOptions).mockReturnValue({ queryFn: loadedOrder } as never)
    loadedOrder.mockResolvedValue({ id: 'last', tasks: [{ id: 'task-1', status: 'IN_PROGRESS' }] })
  })

  afterEach(cleanup)

  it.each(['mechanic', 'status'] as const)('opens the intake dialog from the card menu in the %s view', (view) => {
    renderBoard(view)
    openStepMenu('planned')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fahrzeug annehmen' }))
    expect(screen.getByTestId('intake-dialog')).toHaveTextContent('planned|vehicle-planned')
  })

  it('finishes through the shared task status flow, which shows the finish dialog', async () => {
    renderBoard('mechanic')
    openStepMenu('last')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fertigmelden' }))
    await settle()
    expect(changeTaskStatus).toHaveBeenCalledWith('last', 'task-1', 'DONE', 'IN_PROGRESS')
  })

  it('does not check off a task when the order has gained another one since the board loaded', async () => {
    loadedOrder.mockResolvedValue({
      id: 'last',
      tasks: [{ id: 'task-1', status: 'IN_PROGRESS' }, { id: 'task-2', status: 'NOT_STARTED' }],
    })
    renderBoard('mechanic')
    openStepMenu('last')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fertigmelden' }))
    await settle()
    expect(changeTaskStatus).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('Auftrag wurde inzwischen geändert')
  })

  it('reports a failed order load and changes nothing', async () => {
    loadedOrder.mockRejectedValue(new Error('offline'))
    renderBoard('mechanic')
    openStepMenu('last')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fertigmelden' }))
    await settle()
    expect(changeTaskStatus).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Auftrag konnte nicht geladen werden')
  })

  it('disables a blocked step and says why', () => {
    renderBoard('mechanic')
    openStepMenu('open')
    const item = screen.getByRole('menuitem', { name: /Fertigmelden/ })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(within(item).getByTestId('board-step-reason')).toHaveTextContent('2 Aufgaben offen')
  })

  it('offers no step to a member who may neither accept nor work on tasks', () => {
    accessMock.current = accessForRole(null)
    renderBoard('status')
    expect(screen.queryByTestId('order-card-step-planned')).toBeNull()
    expect(screen.queryByTestId('order-card-step-last')).toBeNull()
    expect(dnd.draggable.size).toBe(0)
  })

  it.each(['INTAKE', 'IN_PROGRESS'])('keeps the waiting reason on a draggable %s card', (status) => {
    const waiting = boardOrder(
      'waits',
      status,
      { kind: 'FINISH', taskId: 'task-1', blockedReason: null, openTaskCount: 1 },
      { estimateState: 'PENDING' },
    )
    vi.mocked(workshopApi.useBoardActive).mockReturnValue({ data: { data: [waiting] }, isLoading: false } as never)
    renderBoard('status')
    expect(dnd.draggable).toContain('waits')
    expect(screen.getByTestId('order-card-waiting-reason-waits')).toHaveTextContent('Grund: KVA ausstehend')
  })

  it('greys the closed status columns with their reason while a card is dragged', () => {
    renderBoard('status')
    expect(screen.queryByTestId('board-column-blocked-reason')).toBeNull()
    act(() => dnd.onDragStart?.({ active: { id: 'open' } }))
    expect(screen.getByTestId('board-column-done')).toHaveTextContent('2 Aufgaben offen')
    expect(screen.getByTestId('board-column-done')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('board-column-intake')).toHaveTextContent('Kein Zurück')
    expect(screen.getByTestId('board-column-inProgress')).not.toHaveAttribute('aria-disabled')
    // The grey must replace the lane background, else the stylesheet order decides and nothing changes.
    expect(screen.getByTestId('board-column-done')).toHaveClass('bg-foreground/10')
    expect(screen.getByTestId('board-column-done')).not.toHaveClass('bg-muted/50')
    expect(screen.getByTestId('board-column-inProgress')).toHaveClass('bg-muted/50')
    expect(screen.getByTestId('board-column-inProgress')).not.toHaveClass('bg-foreground/10')
  })

  it('runs the step when the card is dropped on its allowed column, and nothing on a closed one', async () => {
    renderBoard('status')
    act(() => dnd.onDragEnd?.({ active: { id: 'planned' }, over: { id: 'done' } }))
    expect(screen.queryByTestId('intake-dialog')).toBeNull()
    act(() => dnd.onDragEnd?.({ active: { id: 'planned' }, over: { id: 'intake' } }))
    expect(screen.getByTestId('intake-dialog')).toHaveTextContent('planned|vehicle-planned')
    act(() => dnd.onDragEnd?.({ active: { id: 'last' }, over: { id: 'done' } }))
    await settle()
    expect(changeTaskStatus).toHaveBeenCalledWith('last', 'task-1', 'DONE', 'IN_PROGRESS')
  })
})
