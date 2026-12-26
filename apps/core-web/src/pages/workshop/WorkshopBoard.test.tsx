import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import * as React from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkshopBoard from './WorkshopBoard'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import { i18n } from '@/lib/i18n'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import errorsDe from '../../../../../locales/de/errors.json' with { type: 'json' }

const orderCard = deWorkshop.orderCard
const boardA11y = deWorkshop.board.a11y
const mechanicNoun = boardA11y.resourceNoun.mechanic
const mechanicColumn = (name: string) =>
  i18n.t('board.a11y.resourceColumn', {
    ns: 'workshop',
    resource: mechanicNoun,
    label: name,
  })
const orderNo = 'WO-2026-0001'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

type DragEventLike = { active: { id: string }; over: { id: string } | null }
type AnnouncementArgs = { active: { id: string }; over?: { id: string } | null }
type BoardAnnouncements = Record<
  'onDragStart' | 'onDragOver' | 'onDragEnd' | 'onDragCancel',
  (args: AnnouncementArgs) => string | undefined
>

let capturedOnDragEnd: ((event: DragEventLike) => void) | null = null
let capturedOnDragStart: ((event: { active: { id: string } }) => void) | null = null
let capturedDropAnimation: unknown = 'unset'
let hoveredColumnIds = new Set<string>()
let capturedAnnouncements: BoardAnnouncements | null = null

vi.mock('@dnd-kit/core', () => {
  const DndContext = ({
    children,
    onDragEnd,
    onDragStart,
    accessibility,
  }: {
    children: React.ReactNode
    onDragEnd?: (event: DragEventLike) => void
    onDragStart?: (event: { active: { id: string } }) => void
    accessibility?: { announcements?: BoardAnnouncements }
  }) => {
    capturedOnDragEnd = onDragEnd ?? null
    capturedOnDragStart = onDragStart ?? null
    capturedAnnouncements = accessibility?.announcements ?? null
    return <div data-testid="mock-dnd-context">{children}</div>
  }

  const DragOverlay = ({
    children,
    dropAnimation,
  }: {
    children: React.ReactNode
    dropAnimation?: unknown
  }) => {
    capturedDropAnimation = dropAnimation
    return <>{children}</>
  }

  return {
    DndContext,
    DragOverlay,
    MeasuringStrategy: { Always: 'always' },
    pointerWithin: () => [],
    rectIntersection: () => [],
    MouseSensor: function MouseSensor() {},
    TouchSensor: function TouchSensor() {},
    KeyboardSensor: function KeyboardSensor() {},
    useSensor: () => ({}),
    useSensors: () => [],
    useDroppable: ({ id }: { id: string }) => ({
      isOver: hoveredColumnIds.has(id),
      setNodeRef: () => {},
    }),
    useDraggable: () => ({
      attributes: {},
      listeners: {},
      setNodeRef: () => {},
      transform: null,
    }),
  }
})

vi.mock('@dnd-kit/utilities', () => ({
  CSS: {
    Translate: {
      toString: () => '',
    },
  },
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

/** Radix opens a dropdown on Enter/Space, so keyboard events stand in for a click on the trigger. */
function openAssignMenu(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: 'Enter' })
}

describe('WorkshopBoard', () => {
  const assignMutate = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    accessMock.current = accessForRole('OWNER')
    capturedOnDragEnd = null
    capturedOnDragStart = null
    capturedDropAnimation = 'unset'
    hoveredColumnIds = new Set()
    capturedAnnouncements = null

    ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        mechanics: [
          { id: 'mech-1', name: 'EmployeeMech' },
          { id: 'mech-2', name: 'Demo Mechanic A' },
        ],
        bays: [],
      },
      isLoading: false,
    })

    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        data: [
          {
            id: 'order-1',
            orderNumber: 'WO-2026-0001',
            status: 'INTAKE',
            customer: {
              id: 'customer-1',
              type: 'PRIVATE',
              firstName: 'Max',
              lastName: 'Mustermann',
              companyName: null,
            },
            vehicle: {
              id: 'vehicle-1',
              make: 'Volkswagen',
              model: 'Golf VII',
              year: 2018,
              plate: 'W-12345AB',
            },
            mechanicId: null,
            bayId: null,
            stagingLocationId: null,
            partsStatus: 'SHORTAGE',
            tasks: [],
            createdAt: '2026-04-27T00:00:00.000Z',
            updatedAt: '2026-04-27T00:00:00.000Z',
          },
        ],
      },
      isLoading: false,
    })

    assignMutate.mockResolvedValue({})
    ;(workshopApi.useAssignBoard as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: assignMutate,
    })

    ;(workshopApi.workshopKeys as unknown as { boardActive: () => readonly string[] }).boardActive =
      () => ['workshop', 'board', 'active']
  })

  afterEach(() => {
    cleanup()
  })

  it('lists completed uninvoiced orders in a separate, non-draggable section with the completion time (AUT-1861)', () => {
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        data: [],
        completed: [
          {
            id: 'order-done',
            orderNumber: 'WO-2026-0005',
            customer: { id: 'c', type: 'PRIVATE', firstName: 'Anna', lastName: 'Leitner', companyName: null },
            vehicle: { id: 'v', make: 'Skoda', model: 'Fabia', year: 2019, plate: 'MD-818UA' },
            completedAt: new Date().toISOString(),
            status: 'COMPLETED',
            invoiceState: 'NONE',
          },
        ],
      },
      isLoading: false,
    })
    renderBoard()

    const section = screen.getByTestId('board-column-completed')
    expect(within(section).getByText(deWorkshop.board.completed.title)).toBeInTheDocument()
    expect(within(section).getByText('MD-818UA')).toBeInTheDocument()
    expect(within(section).getByText(/fertig seit \d{2}:\d{2}/)).toBeInTheDocument()
    expect(within(section).getByRole('link')).toHaveAttribute('href', '/workshop/orders/order-done')
    expect(within(section).queryByRole('button', { name: /verschieben/ })).toBeNull()
    expect(screen.getByTestId('board-column-unassigned')).not.toHaveTextContent('WO-2026-0005')
  })

  it('shows both open orders of one vehicle (AUT-4395)', () => {
    const vehicle = { id: 'v', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-2AUF' }
    const boardOrder = (id: string, orderNumber: string) => ({
      id,
      orderNumber,
      status: 'INTAKE',
      customer: null,
      vehicle,
      mechanicId: null,
      bayId: null,
      stagingLocationId: null,
      partsStatus: 'NO_PARTS',
      tasks: [],
      createdAt: '2026-04-27T00:00:00.000Z',
      updatedAt: '2026-04-27T00:00:00.000Z',
    })
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { data: [boardOrder('order-a', 'WO-2026-0011'), boardOrder('order-b', 'WO-2026-0012')] },
      isLoading: false,
    })
    renderBoard()

    expect(screen.getByText('WO-2026-0011')).toBeInTheDocument()
    expect(screen.getByText('WO-2026-0012')).toBeInTheDocument()
  })

  it('shows the empty state of the completed section when nothing is waiting for pickup', () => {
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { data: [], completed: [] },
      isLoading: false,
    })
    renderBoard()

    expect(
      within(screen.getByTestId('board-column-completed')).getByText(deWorkshop.board.completed.emptyTitle),
    ).toBeInTheDocument()
  })

  it('shows orders on an inactive mechanic in the Neu zuweisen column with a quick-assign path', () => {
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        data: [
          {
            id: 'order-9',
            orderNumber: 'WO-2026-0009',
            status: 'INTAKE',
            customer: null,
            vehicle: { id: 'v', make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
            mechanicId: 'mech-inactive',
            bayId: null,
            stagingLocationId: null,
            partsStatus: 'NO_PARTS',
            tasks: [],
            createdAt: '2026-04-27T00:00:00.000Z',
            updatedAt: '2026-04-27T00:00:00.000Z',
          },
        ],
      },
      isLoading: false,
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const column = screen.getByTestId('board-column-reassign')
    expect(within(column).getByText(deWorkshop.board.reassign.title)).toBeInTheDocument()
    expect(within(column).getByText('WO-2026-0009')).toBeInTheDocument()
    expect(within(screen.getByTestId('board-column-unassigned')).queryByText('WO-2026-0009')).toBeNull()

    openAssignMenu(
      within(column).getByRole('button', {
        name: orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0009'),
      }),
    )
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Demo Mechanic A' }))
    expect(assignMutate).toHaveBeenCalledWith({ orderId: 'order-9', mechanicId: 'mech-2', expectedMechanicId: 'mech-inactive' })
  })

  it('WHEN ?view=status THEN five status lanes show, waiting holds the parts-shortage order, nothing is assignable', () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={['/workshop/board?view=status']}>
          <WorkshopBoard />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byStatus })).toBeChecked()
    for (const id of ['scheduled', 'intake', 'inProgress', 'waiting', 'done']) {
      expect(screen.getByTestId(`board-column-${id}`)).toBeInTheDocument()
    }
    const waiting = screen.getByTestId('board-column-waiting')
    expect(within(waiting).getByText('WO-2026-0001')).toBeInTheDocument()
    expect(within(screen.getByTestId('board-column-intake')).queryByText('WO-2026-0001')).toBeNull()
    expect(screen.queryByRole('button', { name: /Zuweisen/ })).toBeNull()
    expect(screen.queryByTestId('board-column-unassigned')).toBeNull()
    expect(assignMutate).not.toHaveBeenCalled()
  })

  it('WHEN the status toggle is clicked THEN the status view and its lanes show', () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <WorkshopBoard />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byStatus }))
    expect(screen.getByRole('radio', { name: deWorkshop.board.viewMode.byStatus })).toBeChecked()
    expect(screen.getByTestId('board-column-waiting')).toBeInTheDocument()
  })

  it('opens a visible Assign menu for the order and sends the chosen mechanic id', () => {
    const queryClient = createQueryClient()

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const assignTrigger = screen.getByRole('button', {
      name: orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    expect(assignTrigger).toHaveTextContent(orderCard.assign)

    openAssignMenu(assignTrigger)
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Demo Mechanic A' }))

    expect(assignMutate).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: 'mech-2', expectedMechanicId: null })
  })

  function renderBoard() {
    return render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )
  }

  function startDrag() {
    act(() => {
      capturedOnDragStart?.({ active: { id: 'order-1' } })
    })
  }

  it('WHEN a card is dragged out of a column THEN that column keeps its height (placeholder present)', () => {
    renderBoard()
    const column = screen.getByTestId('board-column-unassigned')
    startDrag()

    const placeholder = within(column).getByTestId('workshop-order-card-order-1')
    expect(placeholder).toHaveClass('invisible')
    expect(column).toHaveTextContent('1')
  })

  it('WHEN a card is dropped on another column THEN no drop animation runs toward the source', () => {
    renderBoard()
    startDrag()
    expect(capturedDropAnimation).toBeNull()

    act(() => {
      capturedOnDragEnd?.({ active: { id: 'order-1' }, over: { id: 'mech-2' } })
    })

    expect(assignMutate).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: 'mech-2', expectedMechanicId: null })
    expect(capturedDropAnimation).toBeNull()
  })

  it('WHEN the last card is dragged out THEN "Keine Aufträge" does not appear until the drop is applied', () => {
    renderBoard()
    const emptyText = deWorkshop.board.emptyColumn
    expect(within(screen.getByTestId('board-column-unassigned')).queryByText(emptyText)).toBeNull()

    startDrag()

    expect(within(screen.getByTestId('board-column-unassigned')).queryByText(emptyText)).toBeNull()
  })

  it('WHEN a card hovers an empty column THEN a drop slot is shown', () => {
    renderBoard()
    const target = screen.getByTestId('board-column-mech-2')
    expect(within(target).getByText(deWorkshop.board.emptyColumn)).toBeInTheDocument()

    hoveredColumnIds = new Set(['mech-2'])
    startDrag()

    expect(within(target).getByTestId('board-drop-slot')).toBeInTheDocument()
    expect(within(target).queryByText(deWorkshop.board.emptyColumn)).toBeNull()
  })

  it('keeps the dragged card on the board after drop', () => {
    const queryClient = createQueryClient()

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByTestId('workshop-order-card-order-1')).toBeInTheDocument()

    act(() => {
      capturedOnDragEnd?.({
        active: { id: 'order-1' },
        over: { id: 'mech-2' },
      })
    })

    expect(screen.getByTestId('workshop-order-card-order-1')).toBeInTheDocument()
  })

  it('sends selected mechanic id when drag-and-dropping to a mechanic column', () => {
    const queryClient = createQueryClient()

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(capturedOnDragEnd).toBeTruthy()

    act(() => {
      capturedOnDragEnd?.({
        active: { id: 'order-1' },
        over: { id: 'mech-2' },
      })
    })

    expect(assignMutate).toHaveBeenCalledWith({ orderId: 'order-1', mechanicId: 'mech-2', expectedMechanicId: null })
  })

  // Scenario 4: a bay or mechanic move is server-confirmed, so nothing moves until the server answers.
  describe('server-confirmed move', () => {
    function dropOnMechanic() {
      let settleMove: (value: unknown) => void = () => undefined
      let failMove: (error: unknown) => void = () => undefined
      assignMutate.mockReturnValue(
        new Promise((resolve, reject) => {
          settleMove = resolve
          failMove = reject
        }),
      )
      renderBoard()
      act(() => {
        capturedOnDragEnd?.({ active: { id: 'order-1' }, over: { id: 'mech-2' } })
      })
      return { settleMove, failMove }
    }

    it('keeps the card in its column and shows pending on the card and the target column', () => {
      dropOnMechanic()

      const card = screen.getByTestId('workshop-order-card-order-1')
      expect(within(screen.getByTestId('board-column-unassigned')).getByTestId('workshop-order-card-order-1')).toBe(card)
      expect(card).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByTestId('board-column-mech-2')).toHaveAttribute('aria-busy', 'true')
      const assign = within(card).getByRole('button', {
        name: orderCard.assignAria.replace('{{orderNumber}}', orderNo),
      })
      expect(assign).toBeDisabled()
      expect(assign).toHaveTextContent(orderCard.assign)
    })

    it('clears the pending state once the server confirmed the move', async () => {
      const { settleMove } = dropOnMechanic()

      await act(async () => {
        settleMove({})
      })

      expect(screen.getByTestId('workshop-order-card-order-1')).not.toHaveAttribute('aria-busy', 'true')
      expect(screen.getByTestId('board-column-mech-2')).not.toHaveAttribute('aria-busy', 'true')
    })

    it('sends a second drop of the same pending card only once', () => {
      dropOnMechanic()

      act(() => {
        capturedOnDragEnd?.({ active: { id: 'order-1' }, over: { id: 'mech-1' } })
      })

      expect(assignMutate).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['a failed move', new Error('Network down'), deWorkshop.board.assignError],
      ['a 403', Object.assign(new Error('Forbidden resource'), { status: 403 }), errorsDe.codes.HTTP_403],
    ])('clears pending and reports %s', async (_name, error, message) => {
      const { failMove } = dropOnMechanic()

      await act(async () => {
        failMove(error)
      })

      expect(screen.getByTestId('workshop-order-card-order-1')).not.toHaveAttribute('aria-busy', 'true')
      expect(toast.error).toHaveBeenCalledWith(message)
    })

    it.each([
      ['order closed (422)', 422, 'WORKSHOP_BOARD_ORDER_NOT_ACTIVE'],
      ['order gone (404)', 404, 'WORKSHOP_BOARD_ORDER_NOT_FOUND'],
      ['mechanic inactive (404)', 404, 'WORKSHOP_BOARD_MECHANIC_INACTIVE'],
      ['employee not a mechanic (422)', 422, 'WORKSHOP_BOARD_MECHANIC_WRONG_ROLE'],
    ] as const)('names order and reason for a rejected move: %s', async (_name, status, code) => {
      const { failMove } = dropOnMechanic()

      await act(async () => {
        failMove(Object.assign(new Error('rejected'), { status, data: { code } }))
      })

      expect(toast.error).toHaveBeenCalledWith(errorsDe.codes[code].replace('{{orderNumber}}', 'WO-2026-0001'))
    })

    it('names the blocking order, not the moved one, when the bay is occupied (AUT-2511)', async () => {
      const { failMove } = dropOnMechanic()

      await act(async () => {
        failMove(
          Object.assign(new Error('conflict'), {
            status: 409,
            data: {
              code: 'WORKSHOP_BAY_OCCUPIED',
              orderNumber: 'WO-2026-0074',
              startAt: '2026-12-18T08:00:00.000Z',
              endAt: '2026-12-18T10:00:00.000Z',
            },
          }),
        )
      })

      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/von 09:00–11:00 durch WO-2026-0074 belegt/))
      expect(screen.getByTestId('workshop-order-card-order-1')).not.toHaveAttribute('aria-busy', 'true')
    })
  })

  it('announces drag events with the order number and column label instead of ids', () => {
    const queryClient = createQueryClient()

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(capturedAnnouncements).not.toBeNull()
    const announcements = capturedAnnouncements as BoardAnnouncements

    expect(announcements.onDragStart({ active: { id: 'order-1' } })).toBe(
      i18n.t('board.a11y.pickedUp', { ns: 'workshop', order: orderNo }),
    )
    expect(
      announcements.onDragOver({ active: { id: 'order-1' }, over: { id: 'mech-2' } }),
    ).toBe(
      i18n.t('board.a11y.overColumn', {
        ns: 'workshop',
        order: orderNo,
        column: mechanicColumn('Demo Mechanic A'),
      }),
    )
    expect(announcements.onDragOver({ active: { id: 'order-1' }, over: null })).toBe(
      i18n.t('board.a11y.notOverColumn', { ns: 'workshop', order: orderNo }),
    )
    expect(
      announcements.onDragEnd({ active: { id: 'order-1' }, over: { id: 'mech-2' } }),
    ).toBe(
      i18n.t('board.a11y.droppedOn', {
        ns: 'workshop',
        order: orderNo,
        column: mechanicColumn('Demo Mechanic A'),
      }),
    )
    expect(
      announcements.onDragEnd({ active: { id: 'order-1' }, over: { id: '__unassigned__' } }),
    ).toBe(
      i18n.t('board.a11y.droppedOn', {
        ns: 'workshop',
        order: orderNo,
        column: deWorkshop.board.unassigned,
      }),
    )
    expect(announcements.onDragEnd({ active: { id: 'order-1' }, over: null })).toBe(
      i18n.t('board.a11y.droppedOutside', { ns: 'workshop', order: orderNo }),
    )
    expect(announcements.onDragCancel({ active: { id: 'order-1' } })).toBe(
      i18n.t('board.a11y.cancelled', { ns: 'workshop', order: orderNo }),
    )
  })

  // AUT-952: Kompakte Texte — cards with NO_PARTS do not show a repeated "Keine Teile" chip.
  it('WHEN a board card has partsStatus NO_PARTS THEN no Keine Teile chip is rendered', () => {
    const queryClient = createQueryClient()
    ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        data: [
          {
            id: 'order-no-parts',
            orderNumber: 'WO-2026-0099',
            status: 'INTAKE',
            customer: null,
            vehicle: { id: 'v-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-999AA' },
            mechanicId: null,
            bayId: null,
            stagingLocationId: null,
            partsStatus: 'NO_PARTS',
            tasks: [],
            createdAt: '2026-04-27T00:00:00.000Z',
            updatedAt: '2026-04-27T00:00:00.000Z',
          },
        ],
      },
      isLoading: false,
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText('WO-2026-0099')).toBeInTheDocument()
    expect(screen.queryByText('Keine Teile')).not.toBeInTheDocument()
  })
  // AUT-1853: a failed load must never look like an empty day.
  it.each([
    ['board', 'useBoardActive'],
    ['resources', 'useWorkshopResources'],
  ] as const)(
    'WHEN the %s query fails THEN an error with retry is shown instead of empty states, and retry refetches both',
    (_name, hook) => {
      const refetchBoard = vi.fn()
      const refetchResources = vi.fn()
      const failed = (refetch: () => void) => ({
        data: undefined,
        isLoading: false,
        isError: true,
        refetch,
      })
      ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
        hook === 'useBoardActive'
          ? failed(refetchBoard)
          : { data: { data: [] }, isLoading: false, isError: false, refetch: refetchBoard },
      )
      ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
        hook === 'useWorkshopResources'
          ? failed(refetchResources)
          : { data: { mechanics: [], bays: [] }, isLoading: false, isError: false, refetch: refetchResources },
      )

      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter><WorkshopBoard /></MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.getByRole('alert')).toHaveTextContent(deWorkshop.board.loadError.title)
      expect(screen.queryByText(deWorkshop.board.emptyColumn)).not.toBeInTheDocument()
      expect(screen.queryByText(/konfiguriert/)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
      expect(refetchBoard).toHaveBeenCalledTimes(1)
      expect(refetchResources).toHaveBeenCalledTimes(1)
    },
  )

  it('WHEN the role only holds workshop.board.read (DEMO) THEN cards show without Zuweisen and drag grip', () => {
    accessMock.current = accessForRole('DEMO')
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByTestId('workshop-order-card-order-1')).toBeInTheDocument()
    expect(screen.queryByText(orderCard.assign)).not.toBeInTheDocument()
    expect(document.querySelector('[data-dnd-grip-handle]')).toBeNull()
  })

  it('WHEN the role holds workshop.board.assign THEN Zuweisen and drag grip are offered', () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getAllByText(orderCard.assign).length).toBeGreaterThan(0)
    expect(document.querySelector('[data-dnd-grip-handle]')).not.toBeNull()
  })
  describe('column workload (AUT-1867)', () => {
    const loadOrder = (id: string, mechanicId: string | null, plannedLaborHoursOnDay: number) => ({
      id,
      orderNumber: `WO-${id}`,
      status: 'INTAKE',
      customer: null,
      vehicle: { id: `v-${id}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
      mechanicId,
      bayId: null,
      stagingLocationId: null,
      partsStatus: 'NO_PARTS',
      plannedLaborHours: plannedLaborHoursOnDay,
      plannedLaborHoursOnDay,
      tasks: [],
      createdAt: '2026-04-27T00:00:00.000Z',
      updatedAt: '2026-04-27T00:00:00.000Z',
    })
    const fill = (template: string, values: Record<string, string>) =>
      Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template)
    const loadText = deWorkshop.board.load

    it.each([
      ['empty column shows 0 of the target', 7.7, [], 'm1', fill(loadText.ratio, { planned: '0', target: '7,7' }), false],
      ['unknown target shows only the planned hours', null, [4], 'm1', fill(loadText.plannedOnly, { planned: '4' }), false],
      ['work on a day off is overload', 0, [1], 'm1', fill(loadText.ratio, { planned: '1', target: '0' }), true],
    ])('%s', (_name, targetHoursOnDay, hours, columnId, text, overloaded) => {
      ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        data: { mechanics: [{ id: 'm1', name: 'Lukas', targetHoursOnDay }], bays: [] },
        isLoading: false,
      })
      ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        data: { data: (hours as number[]).map((h, i) => loadOrder(`o${i}`, 'm1', h)) },
        isLoading: false,
      })
      renderBoard()

      expect(within(screen.getByTestId(`workload-meter-${columnId}`)).getByText(text)).toBeInTheDocument()
      expect(screen.queryByTestId(`workload-overload-${columnId}`) !== null).toBe(overloaded)
    })

    it('shows no workload meter in the unassigned column', () => {
      ;(workshopApi.useBoardActive as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        data: { data: [loadOrder('a', null, 2)] },
        isLoading: false,
      })
      renderBoard()

      expect(screen.queryByTestId('workload-meter-unassigned')).not.toBeInTheDocument()
    })
  })
})
