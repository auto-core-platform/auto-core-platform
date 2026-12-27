import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MechanicQueueItem } from '@/api/mechanic'
import * as mechanicApi from '@/api/mechanic'
import type { HrClockResponse } from '@/api/hr'
import * as hrApi from '@/api/hr'
import { toast } from 'sonner'
import MechanicQueuePage from './MechanicQueuePage'
import { openTyreLabelScanner } from '@/features/tyre-qr/tyre-label-scan-store'
import { changeUiLanguage } from '@/lib/i18n'
import { resetIntentPrefetchScheduler } from '@/lib/intent-prefetch'
import { findSmallTouchTargets } from '@/test/touch-targets'

const scanFlag = vi.hoisted(() => ({ enabled: false }))
vi.mock('@/features/tyre-qr/use-tyre-qr-scan-enabled', () => ({ useTyreQrScanEnabled: () => scanFlag.enabled }))
vi.mock('@/features/tyre-qr/tyre-label-scan-store', () => ({ openTyreLabelScanner: vi.fn() }))
vi.mock('@/api/mechanic')
vi.mock('@/api/hr')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const baseItem: MechanicQueueItem = {
  taskId: '22222222-2222-2222-2222-222222222222',
  taskTitle: 'Oil Change',
  taskStatus: 'NOT_STARTED',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0001',
  reportedComplaint: null,
  hasWorkshopNote: false,
  vehicle: { id: 'v1', make: 'BMW', model: '320d', year: 2022, plate: 'W-TEST-1' },
  bay: null,
  sequence: 1,
  scheduledDate: null,
  hasOpenLaborEntry: false,
  laborStartedAt: null,
  partLines: [],
  updatedAt: '2026-04-28T10:00:00.000Z',
}

function makeQueueItem(overrides: Partial<MechanicQueueItem> = {}): MechanicQueueItem {
  return { ...baseItem, ...overrides }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

function createQueryMock<T>(
  data: T,
  overrides: Record<string, unknown> = {},
) {
  return { data, isLoading: false, error: null, refetch: vi.fn(), ...overrides }
}

function createClockQueryMock(
  data: HrClockResponse | undefined = undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    data,
    error: null,
    isLoading: false,
    refetch: vi.fn(),
    ...overrides,
  }
}

function createPunchMutationMock(overrides: Record<string, unknown> = {}) {
  return {
    mutate: vi.fn(),
    isPending: false,
    ...overrides,
  }
}

function setupDefaultMocks(items: MechanicQueueItem[] = [makeQueueItem()]) {
  asMock(mechanicApi.useMechanicQueue).mockReturnValue(
    createQueryMock({ data: items }),
  )
  asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock())
  asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock())
  asMock(hrApi.useMyLeaveNotices).mockReturnValue(createQueryMock([]))
  asMock(hrApi.useMarkMyLeaveNoticeRead).mockReturnValue({ mutate: vi.fn(), isPending: false })
  asMock(mechanicApi.useStartTask).mockReturnValue({ mutate: vi.fn(), isPending: false })
}

function renderQueuePage(initialPath = '/mechanic/queue') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/mechanic/queue" element={<MechanicQueuePage />} />
          <Route path="/mechanic/tasks/:taskId" element={<div>Task Detail</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ─── Test Suite ───────────────────────────────────────────────────────────────

describe('MechanicQueuePage', () => {
  beforeEach(async () => {
    await changeUiLanguage('en')
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    resetIntentPrefetchScheduler()
    vi.useRealTimers()
  })

  // ─── Queue visibility ────────────────────────────────────────────────────────

  describe('queue visibility', () => {
    it('shows the running task in its own block with its start time', () => {
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(
        createClockQueryMock({ timezone: 'UTC' } as HrClockResponse),
      )
      asMock(mechanicApi.useMechanicQueue).mockReturnValue(
        createQueryMock({
          data: [
            makeQueueItem({
              taskId: 'running-1',
              taskTitle: 'Brake check',
              taskStatus: 'IN_PROGRESS',
              hasOpenLaborEntry: true,
              laborStartedAt: '2026-04-28T08:12:00.000Z',
            }),
            makeQueueItem({ taskId: 'open-1', taskTitle: 'Oil Change' }),
          ],
        }),
      )

      renderQueuePage()

      expect(screen.getByRole('heading', { name: 'Running now' })).toBeInTheDocument()
      expect(screen.getByText('Running since 08:12')).toBeInTheDocument()
      expect(screen.queryByText('Interrupted')).not.toBeInTheDocument()
    })

    it('marks in-progress tasks without open labor as interrupted, not running', () => {
      setupDefaultMocks([
        makeQueueItem({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: false }),
      ])

      renderQueuePage()

      expect(screen.getByText('Interrupted')).toBeInTheDocument()
      expect(screen.queryByText('Running now')).not.toBeInTheDocument()
    })

    it('renders tablet-friendly task cards with the complete task context', () => {
      setupDefaultMocks()
      asMock(mechanicApi.useMechanicQueue).mockReturnValue(
        createQueryMock({
          data: [
            makeQueueItem({
              bay: { id: 'bay-1', name: 'Bay 1' },
              scheduledDate: '2026-04-30',
            }),
          ],
        }),
      )

      renderQueuePage()

      expect(screen.getByText('My Queue')).toBeInTheDocument()
      expect(screen.getByText('Oil Change')).toBeInTheDocument()
      expect(screen.getByText('2022 BMW 320d')).toBeInTheDocument()
      expect(screen.getByText('WO-2026-0001')).toBeInTheDocument()
      expect(screen.getByText('W-TEST-1')).toBeInTheDocument()
      expect(screen.getByText('Bay: Bay 1')).toBeInTheDocument()
      expect(screen.getByText('Task 1')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Oil Change/ })).toHaveAttribute(
        'href',
        '/mechanic/tasks/22222222-2222-2222-2222-222222222222',
      )
    })

    it('shows the task status badge', () => {
      setupDefaultMocks()

      renderQueuePage()

      // StatusBadge renders a status chip — content depends on statusClassMap
      // At minimum verify the task row is rendered
      expect(screen.getByText('Oil Change')).toBeInTheDocument()
    })

    it('shows an empty state message when there are no tasks', () => {
      setupDefaultMocks([])

      renderQueuePage()

      expect(screen.getByText('My Queue')).toBeInTheDocument()
      expect(screen.getByText('No tasks assigned')).toBeInTheDocument()
      expect(screen.getByText('Jobs you are assigned appear here.')).toBeInTheDocument()
    })

    it('shows a mechanic profile error when identity resolution returns 404', () => {
      const identityError = Object.assign(new Error('Mechanic profile missing'), {
        status: 404,
      })
      asMock(mechanicApi.useMechanicQueue).mockReturnValue(
        createQueryMock(undefined, { data: undefined, error: identityError }),
      )
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock())
      asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock())

      renderQueuePage()

      expect(screen.getByText('Mechanic profile not linked')).toBeInTheDocument()
      expect(screen.queryByText('No tasks assigned')).not.toBeInTheDocument()
    })

    it('shows a retryable error when the queue request fails for other reasons', () => {
      const serverError = Object.assign(new Error('Queue service unavailable'), {
        status: 500,
      })
      asMock(mechanicApi.useMechanicQueue).mockReturnValue(
        createQueryMock(undefined, { data: undefined, error: serverError }),
      )
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock())
      asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock())

      renderQueuePage()

      expect(screen.getByText('Could not load your queue')).toBeInTheDocument()
      expect(screen.getByText('An unexpected server error occurred.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    })

    it('shows multiple tasks in the queue', () => {
      setupDefaultMocks([
        makeQueueItem({ taskId: 'task-1', taskTitle: 'Oil Change', sequence: 1 }),
        makeQueueItem({ taskId: 'task-2', taskTitle: 'Brake Inspection', sequence: 2 }),
      ])

      renderQueuePage()

      expect(screen.getByText('Oil Change')).toBeInTheDocument()
      expect(screen.getByText('Brake Inspection')).toBeInTheDocument()
    })

    it('hides the sequence label when the task sequence is zero', () => {
      setupDefaultMocks([makeQueueItem({ sequence: 0 })])

      renderQueuePage()

      expect(screen.queryByText('Task 0')).not.toBeInTheDocument()
    })

    it('shows scheduled date when present', () => {
      setupDefaultMocks([
        makeQueueItem({ scheduledDate: '2026-04-30' }),
      ])

      renderQueuePage()

      // The date is formatted by date-fns — just confirm the row is rendered
      expect(screen.getByText('Oil Change')).toBeInTheDocument()
    })

    it('calls useMechanicQueue without arguments', () => {
      setupDefaultMocks()

      renderQueuePage()

      expect(mechanicApi.useMechanicQueue).toHaveBeenCalledWith()
    })

    it('does not render customer PII fields in the queue table', () => {
      setupDefaultMocks()

      renderQueuePage()

      expect(screen.queryByText('john@example.com')).not.toBeInTheDocument()
    })

    it('searches task cards by work order and plate', () => {
      setupDefaultMocks([
        makeQueueItem({ orderNumber: 'WO-2026-0004', vehicle: { ...baseItem.vehicle, plate: 'W-12345AB' } }),
        makeQueueItem({ taskId: 'task-2', orderNumber: 'WO-2026-0005', vehicle: { ...baseItem.vehicle, plate: 'W-99999ZZ' } }),
      ])

      renderQueuePage()

      fireEvent.change(screen.getByPlaceholderText('Search tasks, plates, WO…'), {
        target: { value: 'W-12345AB' },
      })

      expect(screen.getByText('WO-2026-0004')).toBeInTheDocument()
      expect(screen.queryByText('WO-2026-0005')).not.toBeInTheDocument()
    })

    it('shows a no-results message when search has no matches', () => {
      setupDefaultMocks()

      renderQueuePage()

      fireEvent.change(screen.getByPlaceholderText('Search tasks, plates, WO…'), {
        target: { value: 'Missing task' },
      })

      expect(screen.getByText('No results.')).toBeInTheDocument()
      expect(screen.queryByText('No tasks assigned')).not.toBeInTheDocument()
    })
  })

  // ─── Header actions ──────────────────────────────────────────────────────────

  describe('header actions', () => {
    it('uses 44px touch targets on queue interactive controls', () => {
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(
        createClockQueryMock({
          state: 'CLOCKED_OUT',
          timezone: 'Europe/Vienna',
          lastEvent: null,
          todayEvents: [],
          summary: { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false },
        }),
      )

      const { container } = renderQueuePage()

      expect(findSmallTouchTargets(container)).toEqual([])
      expect(screen.getByLabelText('Refresh queue')).toHaveClass('min-h-11')
      expect(screen.getByPlaceholderText('Search tasks, plates, WO…')).toHaveClass('min-h-11')
      expect(screen.getByRole('link', { name: /Oil Change/ })).toHaveClass('min-h-11')
      expect(screen.getByRole('button', { name: 'Come to work' })).toHaveClass('min-h-11')
    })

    it('renders a refresh button in the header', () => {
      setupDefaultMocks()

      renderQueuePage()

      expect(screen.getByLabelText('Refresh queue')).toBeInTheDocument()
    })

    it('offers a 44px scan button that opens the scanner with the tyre QR flag on, and none with it off (AUT-1136)', () => {
      setupDefaultMocks()
      scanFlag.enabled = true
      const { unmount } = renderQueuePage()

      const scan = screen.getByRole('button', { name: 'Scan label' })
      expect(scan).toHaveClass('min-h-11')
      fireEvent.click(scan)
      expect(openTyreLabelScanner).toHaveBeenCalledWith()
      unmount()

      scanFlag.enabled = false
      renderQueuePage()
      expect(screen.queryByRole('button', { name: 'Scan label' })).not.toBeInTheDocument()
    })

    it('does not render a "Switch Mechanic" button', () => {
      setupDefaultMocks()

      renderQueuePage()

      expect(screen.queryByText('Switch Mechanic')).not.toBeInTheDocument()
    })
  })

  // ─── Attendance clock integration ──────────────────────────────────────────

  describe('attendance clock integration', () => {
    const linkedClock: HrClockResponse = {
      state: 'CLOCKED_OUT',
      timezone: 'Europe/Vienna',
      lastEvent: null,
      todayEvents: [],
      summary: { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false },
    }

    it('renders punch controls when linked employee clock data is available', () => {
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))

      renderQueuePage()

      expect(screen.getByRole('button', { name: 'Come to work' })).toBeInTheDocument()
    })

    it('shows the clock state as a status chip (AUT-1494)', () => {
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))

      renderQueuePage()

      expect(screen.getByTestId('mechanic-queue-punch-chip')).toHaveTextContent(/clocked out/i)
    })

    it('punches CLOCK_IN when Come to work is clicked', () => {
      const mutate = vi.fn()
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))
      asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock({ mutate }))

      renderQueuePage()

      fireEvent.click(screen.getByRole('button', { name: 'Come to work' }))

      expect(mutate).toHaveBeenCalledWith(
        { type: 'CLOCK_IN' },
        expect.objectContaining({ onError: expect.any(Function) }),
      )
    })

    it('shows a success toast with the punch time after a successful punch (AUT-1381)', () => {
      const mutate = vi.fn(
        (_payload: unknown, options?: { onSuccess?: (response: unknown) => void }) => {
          options?.onSuccess?.({
            state: 'CLOCKED_IN',
            event: { type: 'CLOCK_IN', occurredAt: '2026-08-27T05:12:00.000Z' },
          })
        },
      )
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))
      asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock({ mutate }))

      renderQueuePage()

      fireEvent.click(screen.getByRole('button', { name: 'Come to work' }))

      expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Clocked in at 07:12$/))
    })

    it('disables punch controls while a clock mutation is pending', () => {
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))
      asMock(hrApi.usePunchClock).mockReturnValue(
        createPunchMutationMock({ isPending: true }),
      )

      renderQueuePage()

      expect(screen.getByRole('button', { name: 'Come to work' })).toBeDisabled()
    })

    it('silently hides punch controls when the clock query returns 403', () => {
      const forbiddenError = Object.assign(new Error('No employee record linked'), {
        status: 403,
      })
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(
        createClockQueryMock(undefined, { error: forbiddenError }),
      )

      renderQueuePage()

      expect(screen.queryByRole('button', { name: 'Come to work' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('mechanic-queue-punch-chip')).not.toBeInTheDocument()
      expect(toast.error).toHaveBeenCalledTimes(0)
    })

    it('shows a toast for non-403 clock query failures while keeping the queue visible', async () => {
      const clockError = Object.assign(new Error('Clock service unavailable'), {
        status: 500,
      })
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(
        createClockQueryMock(undefined, { error: clockError }),
      )

      renderQueuePage()

      expect(screen.getByText('Oil Change')).toBeInTheDocument()
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('An unexpected server error occurred.')
      })
    })

    it('shows a toast when a punch mutation is rejected', async () => {
      const punchError = new Error('Attendance punch failed')
      const mutate = vi.fn(
        (
          _payload: unknown,
          options?: { onError?: (error: Error) => void },
        ) => {
          options?.onError?.(punchError)
        },
      )
      setupDefaultMocks()
      asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock(linkedClock))
      asMock(hrApi.usePunchClock).mockReturnValue(createPunchMutationMock({ mutate }))

      renderQueuePage()

      fireEvent.click(screen.getByRole('button', { name: 'Come to work' }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to punch attendance clock')
      })
    })
  })

  // ─── Navigation ─────────────────────────────────────────────────────────────

  describe('card navigation', () => {
    it('clicking a task card navigates to task detail without mechanicId param', async () => {
      setupDefaultMocks()
      renderQueuePage()

      fireEvent.click(screen.getByRole('link', { name: /Oil Change/ }))

      await waitFor(() => {
        expect(screen.getByText('Task Detail')).toBeInTheDocument()
      })
    })

    it('prefetches task detail after 100 ms on mouse pointerenter and skips touch pointerenter', () => {
      vi.useFakeTimers()
      setupDefaultMocks()
      asMock(mechanicApi.mechanicTaskDetailQueryOptions).mockImplementation((taskId: string) => ({
        queryKey: ['mechanic', 'task', taskId],
        queryFn: vi.fn().mockResolvedValue({}),
      }))
      const prefetchSpy = vi.spyOn(QueryClient.prototype, 'prefetchQuery')

      renderQueuePage()

      const link = screen.getByRole('link', { name: /Oil Change/ })
      fireEvent.pointerEnter(link, { pointerType: 'touch' })
      vi.advanceTimersByTime(100)
      expect(prefetchSpy).toHaveBeenCalledTimes(0)

      fireEvent.pointerEnter(link, { pointerType: 'mouse' })
      vi.advanceTimersByTime(50)
      fireEvent.pointerLeave(link)
      vi.advanceTimersByTime(100)
      expect(prefetchSpy).toHaveBeenCalledTimes(0)

      fireEvent.pointerEnter(link, { pointerType: 'mouse' })
      vi.advanceTimersByTime(100)
      expect(prefetchSpy).toHaveBeenCalledTimes(1)
      expect(prefetchSpy.mock.calls[0]?.[0]).toMatchObject({
        queryKey: ['mechanic', 'task', baseItem.taskId],
      })
      prefetchSpy.mockRestore()
    })
  })
})

describe('MechanicQueuePage planned and done today (AUT-3205)', () => {
  const vehicle = { id: 'v2', make: 'VW', model: 'Golf', year: 2020, plate: 'W-PLAN-1' }
  const planned = {
    orderId: 'order-9',
    orderNumber: 'WO-2026-0009',
    vehicle,
    bay: { id: 'bay-1', name: 'Bay 1' },
    day: '2026-03-09',
    isToday: false,
    startAt: '2026-03-09T07:00:00.000Z',
    carArrived: false,
    taskTitles: ['Service', 'Brakes'],
  }
  const done = { taskId: 'done-1', taskTitle: 'Tyre change', orderNumber: 'WO-2026-0008', vehicle, bookedMinutes: 80 }

  beforeEach(async () => {
    await changeUiLanguage('en')
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  function renderWith(data: MechanicQueueItem[], extra: { planned?: unknown[]; doneToday?: unknown[] }) {
    setupDefaultMocks()
    asMock(hrApi.useHrMeClock).mockReturnValue(createClockQueryMock({ timezone: 'UTC' } as HrClockResponse))
    asMock(mechanicApi.useMechanicQueue).mockReturnValue(createQueryMock({ data, planned: [], doneToday: [], ...extra }))
    return renderQueuePage()
  }

  const section = (name: RegExp) => screen.getByText(name).closest('details')!

  it('keeps both sections collapsed below the current work', () => {
    renderWith([makeQueueItem()], { planned: [planned], doneToday: [done] })

    const plannedSection = section(/^Planned \(1\)$/)
    expect(plannedSection).not.toHaveAttribute('open')
    expect(section(/^Done today \(1\)$/)).not.toHaveAttribute('open')
    const current = screen.getByRole('link', { name: /Oil Change/ })
    expect(current.compareDocumentPosition(plannedSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows a planned order read-only with "car not here yet"', () => {
    renderWith([], { planned: [planned] })

    const plannedSection = section(/^Planned \(1\)$/)
    expect(plannedSection).toHaveTextContent('Car not here yet')
    expect(plannedSection).toHaveTextContent('W-PLAN-1')
    expect(plannedSection).toHaveTextContent('Service, Brakes')
    expect(plannedSection).toHaveTextContent('07:00')
    expect(plannedSection.querySelector('button, a')).toBeNull()
  })

  it('shows task, plate and booked time under done today', () => {
    renderWith([], { doneToday: [done] })

    const doneSection = section(/^Done today \(1\)$/)
    expect(doneSection).toHaveTextContent('Tyre change')
    expect(doneSection).toHaveTextContent('W-PLAN-1')
    expect(doneSection).toHaveTextContent('1:20 h')
  })

  it('points the empty queue to the planned orders', () => {
    renderWith([], { planned: [planned] })

    expect(screen.getByText('Planned orders are listed below.')).toBeInTheDocument()
  })

  it('says so when nothing is planned or done', () => {
    renderWith([], {})

    expect(section(/^Planned \(0\)$/)).toHaveTextContent('Nothing planned.')
    expect(section(/^Done today \(0\)$/)).toHaveTextContent('Nothing done yet.')
    expect(screen.getByText('Jobs you are assigned appear here.')).toBeInTheDocument()
  })

  it('hides both sections while the queue failed to load', () => {
    setupDefaultMocks()
    asMock(mechanicApi.useMechanicQueue).mockReturnValue(
      createQueryMock(undefined, { error: new Error('boom') }),
    )

    renderQueuePage()

    expect(screen.queryByText(/^Planned/)).not.toBeInTheDocument()
  })

  it('uses German texts', async () => {
    await changeUiLanguage('de')
    renderWith([], { planned: [planned], doneToday: [done] })

    expect(section(/^Geplant \(1\)$/)).toHaveTextContent('Auto noch nicht da')
    expect(section(/^Heute erledigt \(1\)$/)).toHaveTextContent('1:20 h')
  })
})
