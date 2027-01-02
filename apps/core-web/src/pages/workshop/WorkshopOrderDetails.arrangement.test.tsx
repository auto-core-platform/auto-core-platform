import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { WorkshopOrderDetails } from './WorkshopOrderDetails'
import * as workshopApi from '@/api/workshop'
import * as sortingApi from '@/api/workshop/sorting'
import { changeUiLanguage } from '@/lib/i18n'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import { toast } from 'sonner'
import * as salesApi from '@/api/sales'
import * as invoicesApi from '@/api/invoices'
import * as authSessionApi from '@/api/auth-session'

vi.mock('@/api/workshop/sorting')
vi.mock('@/api/part-supply', () => ({ usePartSupply: () => ({ data: { lines: [] }, isError: false, refetch: vi.fn() }) }))
vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return {
    ...actual,
    useWorkshopOrder: vi.fn(),
    useUpdateWorkshopOrder: vi.fn(),
    useUpdateWorkshopOrderNotes: vi.fn(),
    useCreateWorkshopTask: vi.fn(),
    useDeleteWorkshopTask: vi.fn(),
    useUpdateWorkshopTask: vi.fn(),
    useReplaceWorkshopTaskLineItems: vi.fn(),
    useCatalogSearch: vi.fn(),
    useWorkshopResources: vi.fn(),
    useAssignBoard: vi.fn(),
    useGenerateWorkshopPdf: vi.fn(),
    downloadWorkshopPdf: vi.fn(),
  }
})
vi.mock('@/api/sales')
vi.mock('@/api/invoices')
vi.mock('@/api/auth-session')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn().mockReturnValue('toast-1'),
  },
}))

const taskMenu = /Weitere Aktionen: Oil Change/
const lineMenu = /Mehr zu Oil Filter/

const baseOrder = {
  id: 'order-1',
  order_number: 'WO-001',
  purpose: 'CUSTOMER_REPAIR' as const,
  status: 'IN_PROGRESS' as const,
  customer_id: 'cust-1',
  customer: {
    id: 'cust-1',
    first_name: 'John',
    last_name: 'Doe',
    type: 'PRIVATE' as const,
    email: 'john@example.com',
    phone: '123456789',
  },
  vehicle_id: 'veh-1',
  vehicle: {
    id: 'veh-1',
    year: 2020,
    make: 'Toyota',
    model: 'Corolla',
    vin: 'VIN123',
    plate: 'ABC-123',
  },
  odometer: 85000,
  fuel_level: 75,
  reportedIssue: 'Strange noise from engine',
  notes: 'Customer waiting in lobby',
  tasks: [
    {
      id: 'task-1',
      title: 'Oil Change',
      status: 'IN_PROGRESS' as const,
      done: false,
      mechanicNotes: '',
      lineItems: [
        {
          id: 'line-1',
          type: 'PART' as const,
          itemNo: 'OIL-FLTR',
          description: 'Oil Filter',
          qty: 1,
          unitPrice: 15,
        },
        {
          id: 'line-labor-1',
          type: 'LABOR' as const,
          itemNo: 'LAB-01',
          description: 'Labor line',
          qty: 1.25,
          unitPrice: 120,
          laborOperationId: '550e8400-e29b-41d4-a716-446655440000',
          standardAw: 1.5,
          actualHours: 1,
          internalCostRate: 65,
        },
      ],
    },
    { id: 'task-2', title: 'Brake check', status: 'OPEN' as const, done: false, mechanicNotes: '', lineItems: [] },
  ],
  invoice: null,
  createdAt: '2026-01-15T10:30:00Z',
}

function createMutationMock(overrides: Record<string, unknown> = {}) {
  return {
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue({}),
    isPending: false,
    ...overrides,
  }
}

describe('WorkshopOrderDetails rename, copy and order (AUT-4061)', () => {
  let queryClient: QueryClient
  const replaceLines = vi.fn().mockResolvedValue(baseOrder)
  const updateTask = vi.fn()
  const copyLine = vi.fn()
  const orderLines = vi.fn()
  const orderTasks = vi.fn()

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    vi.clearAllMocks()

    vi.mocked(authSessionApi.selectEffectiveCapabilities).mockReturnValue({ nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true })

    ;(authSessionApi.useAuthSession as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {},
    })

    ;(workshopApi.useWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: baseOrder,
      isLoading: false,
    })
    ;(salesApi.useInvoice as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: null,
      isLoading: false,
    })
    ;(workshopApi.useUpdateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(workshopApi.useUpdateWorkshopOrderNotes as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(workshopApi.useCreateWorkshopTask as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(workshopApi.useDeleteWorkshopTask as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(workshopApi.useUpdateWorkshopTask as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock({ mutateAsync: updateTask }),
    )
    ;(workshopApi.useReplaceWorkshopTaskLineItems as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock({ mutateAsync: replaceLines }),
    )
    ;(invoicesApi.useCreateDraftInvoice as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(invoicesApi.useIssueInvoice as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(invoicesApi.useRegenerateDraftInvoice as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(invoicesApi.useDiscardDraftInvoice as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(invoicesApi.useStartSupplementaryBilling as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(invoicesApi.useUpdateInvoiceDiscount as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
    ;(workshopApi.useGenerateWorkshopPdf as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock({ mutateAsync: vi.fn() }),
    )
    ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { labor: [], parts: [] },
      isFetching: false,
    })
    ;(workshopApi.useWorkshopResources as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { mechanics: [], bays: [] },
      isLoading: false,
    })
    updateTask.mockResolvedValue(baseOrder)
    for (const [hook, mutateAsync] of [
      [sortingApi.useCopyWorkshopTaskLine, copyLine],
      [sortingApi.useReorderWorkshopTaskLines, orderLines],
      [sortingApi.useReorderWorkshopTasks, orderTasks],
    ] as const) {
      mutateAsync.mockResolvedValue(baseOrder)
      vi.mocked(hook).mockReturnValue(createMutationMock({ mutateAsync }) as never)
    }
    ;(workshopApi.useAssignBoard as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
  })

  afterEach(() => {
    cleanup()
  })

  const openTask = (order: unknown = baseOrder) => {
    ;(workshopApi.useWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: order, isLoading: false })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/workshop/orders/order-1']}>
          <Routes>
            <Route path='/workshop/orders/:id' element={<WorkshopOrderDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByText('Oil Change'))
  }

  const titleField = () => screen.getByRole('textbox', { name: 'Titel von Oil Change ändern' })
  const rename = (text: string, key = 'Enter') => {
    fireEvent.click(screen.getByRole('button', { name: 'Titel ändern' }))
    fireEvent.change(titleField(), { target: { value: text } })
    fireEvent.keyDown(titleField(), { key })
  }

  it('saves a new task title on Enter', async () => {
    openTask()
    rename('  Ölservice  ')
    await waitFor(() => expect(updateTask).toHaveBeenCalledExactlyOnceWith({ orderId: 'order-1', taskId: 'task-1', title: 'Ölservice' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Titel von Oil Change ändern' })).toBeNull())
  })

  it.each([
    { text: '   ', key: 'Enter' },
    { text: 'Oil Change', key: 'Enter' },
    { text: 'Anders', key: 'Escape' },
  ])('keeps the stored title for "$text" and $key', ({ text, key }) => {
    openTask()
    rename(text, key)
    expect(updateTask).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Titel ändern' })).toBeInTheDocument()
  })

  it('leaves the field open and says so when the title is refused', async () => {
    updateTask.mockRejectedValue(new Error('gesperrt'))
    openTask()
    rename('Ölservice')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Änderung nicht gespeichert.'))
    expect(titleField()).toHaveValue('Ölservice')
  })

  const editDescription = (text: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Oil Filter' }))
    const field = screen.getByRole('textbox', { name: 'Beschreibung von Oil Filter ändern' })
    fireEvent.change(field, { target: { value: text } })
    fireEvent.keyDown(field, { key: 'Enter' })
  }

  it('saves a corrected line description', async () => {
    openTask()
    editDescription('Ölfilter Mann W 712')
    await waitFor(() => expect(replaceLines).toHaveBeenCalled())
    expect(replaceLines.mock.calls[0][0].items[0]).toMatchObject({ id: 'line-1', description: 'Ölfilter Mann W 712', unitPrice: 15 })
  })

  it('keeps the stored description when the field is emptied', () => {
    openTask()
    editDescription('  ')
    expect(replaceLines).not.toHaveBeenCalled()
  })

  it('copies a line from its menu', async () => {
    openTask()
    await chooseFromMoreMenu(lineMenu, 'Kopieren')
    await waitFor(() => expect(copyLine).toHaveBeenCalledWith({ orderId: 'order-1', taskId: 'task-1', lineId: 'line-1' }))
  })

  it('moves a line down and offers no way up for the first one', async () => {
    openTask()
    openMoreMenu(lineMenu)
    expect(await screen.findByRole('menuitem', { name: 'Nach oben' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nach unten' }))
    await waitFor(() => expect(orderLines).toHaveBeenCalledWith({ orderId: 'order-1', taskId: 'task-1', lineIds: ['line-labor-1', 'line-1'] }))
  })

  it('moves a task down from its menu and reports a stale list', async () => {
    orderTasks.mockRejectedValue(new Error('Liste veraltet'))
    openTask()
    await chooseFromMoreMenu(taskMenu, 'Nach unten')
    await waitFor(() => expect(orderTasks).toHaveBeenCalledWith({ orderId: 'order-1', taskIds: ['task-2', 'task-1'] }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Änderung nicht gespeichert.'))
  })

  it('offers no changes once the invoice is issued', () => {
    openTask({ ...baseOrder, status: 'INVOICED' })
    expect(screen.queryByRole('button', { name: 'Titel ändern' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: /Beschreibung von/ })).toBeNull()
    openMoreMenu(lineMenu)
    expect(screen.queryByRole('menuitem', { name: 'Kopieren' })).toBeNull()
  })

  it('has the labels in English', async () => {
    await changeUiLanguage('en')
    try {
      openTask()
      expect(screen.getByRole('button', { name: 'Change title' })).toBeInTheDocument()
      openMoreMenu('More for Oil Filter')
      expect(await screen.findByRole('menuitem', { name: 'Copy' })).toBeInTheDocument()
      expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeInTheDocument()
    } finally {
      cleanup()
      await changeUiLanguage('de')
    }
  })
})
