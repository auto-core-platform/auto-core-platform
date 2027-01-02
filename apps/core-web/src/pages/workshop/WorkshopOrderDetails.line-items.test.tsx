import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { WorkshopOrderDetails } from './WorkshopOrderDetails'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'

const actualHoursLabel = `${deWorkshop.taskLineEditor.actualHoursAria}: Labor line`
import * as salesApi from '@/api/sales'
import * as invoicesApi from '@/api/invoices'
import * as authSessionApi from '@/api/auth-session'

const partSupply = vi.hoisted(() => ({ lines: [] as unknown[] }))
vi.mock('@/api/part-supply', () => ({ usePartSupply: () => ({ data: { lines: partSupply.lines }, isError: false, refetch: vi.fn() }) }))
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

describe('WorkshopOrderDetails line-item persistence', () => {
  let queryClient: QueryClient
  const replaceTaskLineItemsMutateAsync = vi.fn().mockResolvedValue(baseOrder)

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
      createMutationMock(),
    )
    ;(workshopApi.useReplaceWorkshopTaskLineItems as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock({ mutateAsync: replaceTaskLineItemsMutateAsync }),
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
    ;(workshopApi.useAssignBoard as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutationMock(),
    )
  })

  afterEach(() => {
    cleanup()
  })

  it('shows supplier, purchase order and missing date on the ordered part line (AUT-3297)', () => {
    partSupply.lines = [{ lineId: 'line-1', transfers: [], orders: [{ purchaseOrderId: 'po-1', orderNumber: 'PO-2026-0007', vendorName: 'Hella', expectedDate: null, overdue: false }] }]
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

    expect(screen.getByTestId('line-supply').textContent).toContain('Bestellt bei Hella·PO-2026-0007·kein Termin')
    partSupply.lines = []
  })

  it.each([{ commit: 'blur' }, { commit: 'Enter' }])('forwards labor metadata fields when saving task line items on $commit', async ({ commit }) => {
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
    fireEvent.change(screen.getByLabelText(actualHoursLabel), { target: { value: '1.75' } })
    if (commit === 'Enter') {
      // AUT-2269: the hinted Enter key still commits the value (blur → save).
      screen.getByLabelText(actualHoursLabel).focus()
      fireEvent.keyDown(screen.getByLabelText(actualHoursLabel), { key: 'Enter' })
    } else {
      fireEvent.blur(screen.getByLabelText(actualHoursLabel))
    }

    await waitFor(() => {
      expect(replaceTaskLineItemsMutateAsync).toHaveBeenCalledWith({
        orderId: 'order-1',
        taskId: 'task-1',
        expectedLineItemsVersion: 0,
        items: [
          {
            id: 'line-1',
            type: 'PART',
            itemNo: 'OIL-FLTR',
            description: 'Oil Filter',
            qty: 1,
            unitPrice: 15,
            laborOperationId: undefined,
            standardAw: null,
            actualHours: null,
            internalCostRate: null,
          },
          {
            id: 'line-labor-1',
            type: 'LABOR',
            itemNo: 'LAB-01',
            description: 'Labor line',
            qty: 1.25,
            unitPrice: 120,
            laborOperationId: '550e8400-e29b-41d4-a716-446655440000',
            standardAw: 1.5,
            actualHours: 1.75,
            internalCostRate: 65,
          },
        ],
      })
    })
  })

  // Regression: line items are saved server-confirmed (prices, tax), but nothing on the task showed that a save was running.
  it.each([
    { pendingTaskId: 'task-1', visible: true },
    { pendingTaskId: 'task-2', visible: false },
  ])('shows the saving status on the task only while its own save runs ($pendingTaskId)', ({ pendingTaskId, visible }) => {
    void queryClient
      .getMutationCache()
      .build(queryClient, { mutationKey: workshopApi.workshopKeys.taskLineItemsSave(), mutationFn: () => new Promise(() => undefined) })
      .execute({ taskId: pendingTaskId })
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

    expect(screen.queryByRole('status', { name: 'Positionen werden gespeichert…' }) !== null).toBe(visible)
  })
})
