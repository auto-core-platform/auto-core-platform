import { onLoanerReturnRequest } from '@/features/actions/loaner-return-request'
import type { FixtureRole } from '@/access/role-permissions'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTyreLabelScanner } from '@/features/tyre-qr/tyre-label-scan-store'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { setPurchaseOrderDetailMarkSent } from '@/features/actions/purchasing-vendor-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import * as workOrderRowActions from '@/features/actions/work-order-row-actions'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { GlobalSearch } from './GlobalSearch'
import * as searchHook from '@/hooks/useGlobalSearch'
import * as authSession from '@/api/auth-session'
import * as workshopApi from '@/api/workshop'
import * as customersApi from '@/api/customers'
import * as vehiclesApi from '@/api/vehicles'
import * as estimatesApi from '@/api/workshop-estimates'
import * as salesOrdersApi from '@/api/sales-orders'
import * as purchaseOrdersApi from '@/api/purchase-orders'
import * as purchaseInvoicesApi from '@/api/usePurchaseInvoices'
import * as vendorsApi from '@/api/vendors'

const mockNavigate = vi.fn()
const mockCustomerDelete = vi.fn()
const mockSalesOrderDelete = vi.fn()
const mockCancelLoanerBooking = vi.fn()
const mockDeletePurchaseOrder = vi.fn()
const mockDeleteVendor = vi.fn()
const mockMarkPOSent = vi.fn().mockResolvedValue({})
const authState = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

vi.mock('@/features/tyre-qr/tyre-label-scan-store', async (original) => ({
  ...(await original<typeof import('@/features/tyre-qr/tyre-label-scan-store')>()),
  openTyreLabelScanner: vi.fn(),
}))
vi.mock('@/hooks/useGlobalSearch')
vi.mock('@/api/auth-session', async (original) => ({ ...await original<typeof import('@/api/auth-session')>(), useAuthSession: vi.fn() }))
const accessState = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(accessState.role) }
})
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-1', code: 'W', name: 'Wien', legalEntityId: 'le-1' }] }),
}))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ claims: { role: authState.role } }),
}))
vi.mock('@/api/workshop', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop')>('@/api/workshop')
  return {
    ...actual,
    useWorkshopOrder: vi.fn(),
    useGenerateWorkshopPdf: () => ({ mutateAsync: vi.fn() }),
    useAssignBoard: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopTask: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopOrder: () => ({ mutateAsync: vi.fn() }),
    useWorkshopResources: () => ({ data: undefined, isLoading: false }),
  }
})
vi.mock('@/api/customers', async () => {
  const actual = await vi.importActual<typeof import('@/api/customers')>('@/api/customers')
  return { ...actual, useCustomer: vi.fn() }
})
vi.mock('@/api/vehicles', async () => {
  const actual = await vi.importActual<typeof import('@/api/vehicles')>('@/api/vehicles')
  return { ...actual, useVehicle: vi.fn() }
})
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopEstimateVersion: vi.fn() }
})
vi.mock('@/api/tyre-storage', () => ({
  useTyreSet: () => ({ data: undefined, isLoading: false }),
  useDueTyreSets: () => ({ data: { data: [{ id: 'due-1' }, { id: 'due-2' }] }, isLoading: false }),
}))
vi.mock('@/api/useCreditNotes', async () => {
  const actual = await vi.importActual<typeof import('@/api/useCreditNotes')>('@/api/useCreditNotes')
  return { ...actual, useCreditNote: () => ({ data: undefined, isLoading: false }) }
})
vi.mock('@/pages/customers/use-customer-delete-handler', () => ({
  useCustomerDeleteHandler: () => mockCustomerDelete,
}))
vi.mock('@/pages/sales-orders/use-sales-order-delete-handler', () => ({
  useSalesOrderDeleteHandler: (options?: { onDeleted?: () => void }) => {
    return async (id: string) => {
      await mockSalesOrderDelete(id)
      options?.onDeleted?.()
    }
  },
}))
vi.mock('@/api/sales-orders', async () => {
  const actual = await vi.importActual<typeof import('@/api/sales-orders')>('@/api/sales-orders')
  return { ...actual, useSalesOrder: vi.fn() }
})
vi.mock('@/api/purchase-orders', async () => {
  const actual = await vi.importActual<typeof import('@/api/purchase-orders')>('@/api/purchase-orders')
  return {
    ...actual,
    usePurchaseOrder: vi.fn(() => ({ data: undefined, isLoading: false })),
    useMarkPOSent: () => ({ mutateAsync: mockMarkPOSent, isPending: false }),
    useDeletePurchaseOrder: () => ({ mutateAsync: mockDeletePurchaseOrder.mockResolvedValue({}) }),
    useDeletePOItem: () => ({ mutateAsync: vi.fn().mockResolvedValue({}) }),
  }
})
vi.mock('@/api/usePurchaseInvoices', async () => {
  const actual = await vi.importActual<typeof import('@/api/usePurchaseInvoices')>('@/api/usePurchaseInvoices')
  return {
    ...actual,
    useUnbilledReceipts: vi.fn(() => ({ data: [] })),
  }
})
vi.mock('@/api/vendors', async () => {
  const actual = await vi.importActual<typeof import('@/api/vendors')>('@/api/vendors')
  return {
    ...actual,
    useVendor: vi.fn(() => ({ data: undefined, isLoading: false })),
    useDeleteVendor: () => ({ mutateAsync: mockDeleteVendor.mockResolvedValue({}) }),
  }
})
vi.mock('@/api/loaner-vehicles', async () => {
  const actual = await vi.importActual<typeof import('@/api/loaner-vehicles')>('@/api/loaner-vehicles')
  return { ...actual, useCancelLoanerBooking: () => ({ mutateAsync: mockCancelLoanerBooking }) }
})

const PLACEHOLDER = 'Search parts, customers, vehicles, jobs…'

const workshopOrder = {
  id: 'order-1',
  order_number: 'WO-2026-0001',
  status: 'INTAKE' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
  customer: { id: 'cust-1', first_name: 'Erika', last_name: 'Example', type: 'PERSON' as const },
  vehicle: { id: 'veh-1', year: 2020, make: 'VW', model: 'Golf' },
}

function mockSession(role: FixtureRole = 'ADMIN', tyreQrScanEnabled = false) {
  accessState.role = role
  vi.mocked(authSession.useAuthSession).mockReturnValue({
    data: {
      userId: 'user-1',
      activeTenant: { id: 'tenant-1' },
      activeRole: role,
      activeSiteId: 'site-1',
      platformRole: undefined,
      tyreQrScanEnabled,
    },
  } as unknown as ReturnType<typeof authSession.useAuthSession>)
}

function renderOnRoute(path: string, onOpenChange = vi.fn()) {
  return renderWithQueryClient(
    <DashboardWidgetsProvider userKey="user-1" tenantId="tenant-1">
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/workshop/orders/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/customers/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/sales-orders/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/purchase-orders/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/vendors/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/vehicles/:id"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/workshop/tyre-storage"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/sales/invoices"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/dashboard"
            element={
              <>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
          <Route
            path="/sales-orders"
            element={
              <>
                <table>
                  <tbody>
                    <tr data-table-row="true" data-row-id="so-2" tabIndex={-1}>
                      <td>SO-2026-0002</td>
                    </tr>
                  </tbody>
                </table>
                <GlobalSearch open={true} onOpenChange={onOpenChange} />
                <EntityActionConfirmHost />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </DashboardWidgetsProvider>,
  )
}

describe('GlobalSearch context actions', () => {
  beforeEach(async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('settings')
    await ensureNamespaceLoaded('customers')
    await ensureNamespaceLoaded('sales')
    vi.clearAllMocks()
    mockMarkPOSent.mockResolvedValue({})
    authState.role = 'ADMIN'
    mockSession()
    vi.mocked(searchHook.useGlobalSearch).mockReturnValue({
      groups: [],
      isLoading: false,
      isSearching: false,
      error: null,
    })
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: workshopOrder,
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)
    vi.mocked(customersApi.useCustomer).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as ReturnType<typeof customersApi.useCustomer>)
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as ReturnType<typeof vehiclesApi.useVehicle>)
    vi.mocked(estimatesApi.useWorkshopEstimateVersion).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof estimatesApi.useWorkshopEstimateVersion>)
    vi.mocked(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof salesOrdersApi.useSalesOrder>)
    vi.mocked(purchaseInvoicesApi.useUnbilledReceipts).mockReturnValue({
      data: [],
    } as unknown as ReturnType<typeof purchaseInvoicesApi.useUnbilledReceipts>)
  })

  afterEach(() => {
    setPurchaseOrderDetailMarkSent(null)
    vi.restoreAllMocks()
    cleanup()
  })

  it('lists registry actions on a workshop order detail route and runs check-in', () => {
    const onOpenChange = vi.fn()
    renderOnRoute('/workshop/orders/order-1', onOpenChange)

    expect(screen.getByText('Current record')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Vehicle check-in'))

    expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-1/check-in')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  // Catches the palette offering a loaner cancel that confirmed and never reached a cancel mutation.
  it('cancels the loaner booking of the order through the palette run context', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: {
        ...workshopOrder,
        loanerBooking: {
          id: 'booking-1',
          status: 'RESERVED',
          plannedFrom: '2026-12-01T07:00:00.000Z',
          plannedTo: '2026-12-02T16:00:00.000Z',
          loanerVehicleId: 'loaner-1',
          displayName: 'Golf',
          vehicleMake: 'VW',
          vehicleModel: 'Golf',
          vehiclePlate: null,
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)

    renderOnRoute('/workshop/orders/order-1')
    fireEvent.click(screen.getByText('Cancel loaner booking'))
    fireEvent.click(screen.getByText(/Erika Example/))

    const alert = screen.getByRole('alertdialog')
    expect(mockCancelLoanerBooking).not.toHaveBeenCalled()
    fireEvent.click(within(alert).getByRole('button', { name: 'Cancel booking' }))
    expect(mockCancelLoanerBooking).toHaveBeenCalledWith('booking-1')
  })

  it('asks the open order to show the loaner return dialog in place instead of navigating', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: {
        ...workshopOrder,
        loanerBooking: {
          id: 'booking-1',
          status: 'HANDED_OVER',
          plannedFrom: '2026-12-01T07:00:00.000Z',
          plannedTo: '2026-12-02T16:00:00.000Z',
          loanerVehicleId: 'loaner-1',
          displayName: 'Golf',
          vehicleMake: 'VW',
          vehicleModel: 'Golf',
          vehiclePlate: null,
        },
      },
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)
    const onReturnRequest = vi.fn(() => true)
    const unsubscribe = onLoanerReturnRequest(onReturnRequest)
    mockNavigate.mockClear()

    renderOnRoute('/workshop/orders/order-1')
    fireEvent.click(screen.getByText('Take back loaner vehicle'))
    fireEvent.click(screen.getByText(/Erika Example/))

    expect(onReturnRequest).toHaveBeenCalledWith('booking-1')
    expect(mockNavigate).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('sales order delete via Cmd+K', async () => {
    await changeUiLanguage('de')
    const salesOrder = {
      id: 'so-1',
      order_number: 'SO-2026-0001',
      status: 'DRAFT' as const,
      customer_id: 'cust-1',
      customer: {
        id: 'cust-1',
        type: 'COMPANY' as const,
        company_name: 'Example GmbH',
        first_name: 'Erika',
        last_name: 'Example',
        email: 'contact@example.test',
      },
      vehicle: null,
      total_amount: '0.00',
      items: [],
      invoice: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    vi.mocked(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: salesOrder,
      isLoading: false,
    } as unknown as ReturnType<typeof salesOrdersApi.useSalesOrder>)

    const onOpenChange = vi.fn()
    renderOnRoute('/sales-orders/so-1', onOpenChange)

    fireEvent.click(screen.getByText('Löschen'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockSalesOrderDelete).not.toHaveBeenCalled()

    const alert = screen.getByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: 'Löschen' }))
    expect(mockSalesOrderDelete).toHaveBeenCalledWith('so-1')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales-orders'))
  })

  it('sales order delete via Cmd+K on a focused list row', async () => {
    await changeUiLanguage('de')
    const salesOrder = {
      id: 'so-2',
      order_number: 'SO-2026-0002',
      status: 'DRAFT' as const,
      customer_id: 'cust-1',
      customer: {
        id: 'cust-1',
        type: 'COMPANY' as const,
        company_name: 'Example GmbH',
        first_name: 'Erika',
        last_name: 'Example',
        email: 'contact@example.test',
      },
      vehicle: null,
      total_amount: '0.00',
      items: [],
      invoice: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    vi.mocked(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: salesOrder,
      isLoading: false,
    } as unknown as ReturnType<typeof salesOrdersApi.useSalesOrder>)

    function ListWithPalette({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
      const [open, setOpen] = useState(false)
      useEffect(() => {
        const row = document.querySelector('[data-row-id="so-2"]') as HTMLElement | null
        row?.focus()
        setOpen(true)
      }, [])
      return (
        <>
          <table>
            <tbody>
              <tr data-table-row="true" data-row-id="so-2" tabIndex={-1}>
                <td>SO-2026-0002</td>
              </tr>
            </tbody>
          </table>
          <GlobalSearch
            open={open}
            onOpenChange={(next) => {
              setOpen(next)
              onOpenChange(next)
            }}
          />
          <EntityActionConfirmHost />
        </>
      )
    }

    const onOpenChange = vi.fn()
    renderWithQueryClient(
      <MemoryRouter initialEntries={['/sales-orders']}>
        <Routes>
          <Route path="/sales-orders" element={<ListWithPalette onOpenChange={onOpenChange} />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('Löschen')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Löschen'))
    const alert = screen.getByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: 'Löschen' }))
    expect(mockSalesOrderDelete).toHaveBeenCalledWith('so-2')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales-orders'))
  })

  it('confirms customer delete through the shared AlertDialog host from the palette', () => {
    vi.mocked(customersApi.useCustomer).mockReturnValue({
      data: {
        id: 'cust-1',
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Example',
        email: 'erika@example.test',
        phone: null,
        address_city: null,
        address_country: null,
      },
      isLoading: false,
    } as ReturnType<typeof customersApi.useCustomer>)

    const onOpenChange = vi.fn()
    renderOnRoute('/customers/cust-1', onOpenChange)

    fireEvent.click(screen.getByText('Delete'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockCustomerDelete).not.toHaveBeenCalled()

    const alert = screen.getByRole('alertdialog')
    expect(alert).toHaveTextContent('Are you sure you want to delete this customer?')

    fireEvent.click(within(alert).getByRole('button', { name: 'Cancel' }))
    expect(mockCustomerDelete).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Delete'))
    const alertAgain = screen.getByRole('alertdialog')
    fireEvent.click(within(alertAgain).getByRole('button', { name: 'Delete' }))
    expect(mockCustomerDelete).toHaveBeenCalledWith('cust-1')
  })

  it('opens cmdk sub-pages for actions with children, navigates back on Backspace/Esc, and runs leaf child', () => {
    const assignMechanic = vi.fn()
    const updateTaskState = vi.fn()
    const originalCreate = workOrderRowActions.createWorkshopOrderRowActions

    vi.spyOn(workOrderRowActions, 'createWorkshopOrderRowActions').mockImplementation((t) => [
      ...originalCreate(t),
      {
        id: 'workOrder.assignMechanic',
        kind: 'run',
        label: 'Assign mechanic',
        isAllowed: () => true,
        isEnabled: () => true,
        children: [
          {
            id: 'workOrder.assignMechanic.m1',
            label: 'Alex Gruber',
            run: () => assignMechanic('m1'),
          },
        ],
        run: () => undefined,
      },
      {
        id: 'workOrder.taskState',
        kind: 'run',
        label: 'Task status',
        isAllowed: () => true,
        isEnabled: () => true,
        children: () => [
          {
            id: 'workOrder.taskState.t1',
            label: 'Brake inspection',
            children: [
              {
                id: 'workOrder.taskState.t1.done',
                label: 'Mark done',
                run: () => updateTaskState('t1', 'DONE'),
              },
            ],
          },
        ],
        run: () => undefined,
      },
    ])

    const onOpenChange = vi.fn()
    renderOnRoute('/workshop/orders/order-1', onOpenChange)

    fireEvent.click(screen.getByText('Assign mechanic'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByText('Alex Gruber')).toBeInTheDocument()

    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'Backspace' })
    expect(screen.queryByText('Alex Gruber')).toBeNull()
    expect(screen.getByRole('option', { name: /Assign mechanic/i })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Task status'))
    expect(screen.getByRole('option', { name: /Brake inspection/i })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Brake inspection'))
    expect(screen.getByText('Mark done')).toBeInTheDocument()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.queryByText('Mark done')).toBeNull()
    expect(screen.getByRole('option', { name: /Brake inspection/i })).toBeInTheDocument()

    fireEvent.click(screen.getByText('Brake inspection'))
    fireEvent.click(screen.getByText('Mark done'))
    expect(updateTaskState).toHaveBeenCalledWith('t1', 'DONE')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('offers prefilled create workshop order on a vehicle detail route', () => {
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: {
        id: 'veh-1',
        year: 2020,
        make: 'VW',
        model: 'Golf',
        customer: { id: 'cust-1', first_name: 'Erika', last_name: 'Example', type: 'PERSON' },
      },
      isLoading: false,
    } as ReturnType<typeof vehiclesApi.useVehicle>)

    renderOnRoute('/vehicles/veh-1')
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'workshop' } })
    fireEvent.click(screen.getByText('New order'))

    expect(mockNavigate).toHaveBeenCalledWith(
      '/workshop/intake?vehicleId=veh-1&customerId=cust-1',
    )
  })

  describe('estimate row on the estimates list', () => {
    const estimateVersion = {
      id: 'ver-1',
      estimate_number: 'KV-2026-0001',
      version: 2,
      workshop_order_id: 'order-9',
      status: 'SENT',
    }

    function renderEstimateList(version: Record<string, unknown> = estimateVersion) {
      vi.mocked(estimatesApi.useWorkshopEstimateVersion).mockReturnValue({
        data: version,
        isLoading: false,
      } as unknown as ReturnType<typeof estimatesApi.useWorkshopEstimateVersion>)
      const tree = (open: boolean) => (
        <MemoryRouter initialEntries={['/workshop/estimates']}>
          <table>
            <tbody>
              <tr data-table-row="true" data-row-id="ver-1">
                <td>
                  <a href="/workshop/orders/order-9" data-testid="row-link">
                    row
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
          <GlobalSearch open={open} onOpenChange={vi.fn()} />
        </MemoryRouter>
      )
      const view = renderWithQueryClient(tree(false))
      screen.getByTestId('row-link').focus()
      view.rerender(tree(true))
    }

    it('offers estimate.open for the row that had focus and navigates to the version', () => {
      renderEstimateList()

      expect(screen.getByText('Current record')).toBeInTheDocument()
      fireEvent.click(screen.getByText('Open estimate'))

      expect(mockNavigate).toHaveBeenCalledWith('/workshop/orders/order-9#estimate-version-2')
    })

    it('offers the follow-up (estimate.followUp) and links to the list dialog for that version', () => {
      renderEstimateList()

      fireEvent.click(screen.getByText('Follow up'))

      expect(mockNavigate).toHaveBeenCalledWith(
        '/workshop/estimates?version=ver-1&number=KV-2026-0001&action=estimate.followUp',
      )
    })

    it('offers no follow-up for a draft version (AUT-2529)', () => {
      renderEstimateList({ ...estimateVersion, status: 'DRAFT' })

      expect(screen.getByText('Open estimate')).toBeInTheDocument()
      expect(screen.queryByText('Follow up')).toBeNull()
    })

    it('offers no estimate action to a role that cannot manage estimates', () => {
      authState.role = 'TECH'
      mockSession('TECH')
      renderEstimateList()

      expect(screen.queryByText('Open estimate')).toBeNull()
      expect(screen.queryByText('Follow up')).toBeNull()
    })

    it('offers no estimate action when no row had focus', () => {
      vi.mocked(estimatesApi.useWorkshopEstimateVersion).mockReturnValue({
        data: estimateVersion,
        isLoading: false,
      } as unknown as ReturnType<typeof estimatesApi.useWorkshopEstimateVersion>)
      renderWithQueryClient(
        <MemoryRouter initialEntries={['/workshop/estimates']}>
          <GlobalSearch open={true} onOpenChange={vi.fn()} />
        </MemoryRouter>,
      )

      expect(screen.queryByText('Open estimate')).toBeNull()
    })
  })

  // AUT-886: a bulk action on the selected rows is a registry action, so it must be reachable from Cmd+K too.
  it('lists the actions for the selected rows of the list on screen and runs the picked one', () => {
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()
    renderOnRoute('/dashboard', onOpenChange)

    act(() =>
      publishSelectionPaletteSection({
        heading: 'Selection',
        items: [{ id: 'inventoryItem.bulkAdjustPrice', label: 'Change price', description: '2 parts selected', onSelect }],
      }),
    )
    fireEvent.click(screen.getByText('Change price'))

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    act(() => publishSelectionPaletteSection(null))
    expect(screen.queryByText('Change price')).not.toBeInTheDocument()
  })

  it('shows only the page action, no record actions, off a record page', () => {
    renderOnRoute('/dashboard')
    expect(screen.getByRole('option', { name: /Add widget/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Delete/ })).not.toBeInTheDocument()
    expect(screen.getByText('Create Sales Order')).toBeInTheDocument()
  })

  describe('purchase order and vendor detail context actions', () => {
    const draftPO = {
      id: 'po-1',
      vendor_id: 'vendor-1',
      order_number: 'PO-2026-0001',
      status: 'DRAFT' as const,
      createdAt: '2026-08-18T00:00:00.000Z',
      items: [
        {
          id: 'item-1',
          catalog_item_id: 'cat-1',
          quantity: 2,
          quantity_received: 0,
          unit_cost: 10,
          catalog_item: { sku: 'SKU-1', name: 'Oil filter' },
        },
      ],
    }

    it('shows PO header/quick-add/delete actions on /purchase-orders/:id, opens ?action= for receive, and confirms delete via EntityActionConfirmHost', () => {
      vi.mocked(purchaseOrdersApi.usePurchaseOrder).mockReturnValue({
        data: draftPO,
        isLoading: false,
      } as unknown as ReturnType<typeof purchaseOrdersApi.usePurchaseOrder>)

      renderOnRoute('/purchase-orders/po-1')
      expect(screen.getByText('Current record')).toBeInTheDocument()
      expect(screen.getByText('Mark as sent')).toBeInTheDocument()
      expect(screen.getByText('Receive goods')).toBeInTheDocument()
      expect(screen.getByText('Add item')).toBeInTheDocument()

      fireEvent.click(screen.getByText('Receive goods'))
      expect(mockNavigate).toHaveBeenCalledWith('/purchase-orders/po-1?action=purchaseOrder.receive', { replace: true })

      fireEvent.click(screen.getByText('Delete'))
      const dialog = screen.getByRole('alertdialog')
      expect(within(dialog).getByText('Delete purchase order')).toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
      expect(mockDeletePurchaseOrder).toHaveBeenCalledWith('po-1')
    })

    it('marks the open purchase order sent through the page handler', () => {
      const pageHandler = vi.fn()
      setPurchaseOrderDetailMarkSent({ orderId: 'po-1', run: pageHandler })
      vi.mocked(purchaseOrdersApi.usePurchaseOrder).mockReturnValue({
        data: draftPO,
        isLoading: false,
      } as unknown as ReturnType<typeof purchaseOrdersApi.usePurchaseOrder>)

      renderOnRoute('/purchase-orders/po-1')
      fireEvent.click(screen.getByText('Mark as sent'))

      expect(pageHandler).toHaveBeenCalledTimes(1)
      expect(mockMarkPOSent).not.toHaveBeenCalled()
    })

    it('marks a purchase order sent from the palette when no detail page is open', () => {
      vi.mocked(purchaseOrdersApi.usePurchaseOrder).mockReturnValue({
        data: draftPO,
        isLoading: false,
      } as unknown as ReturnType<typeof purchaseOrdersApi.usePurchaseOrder>)

      renderOnRoute('/purchase-orders/po-1')
      fireEvent.click(screen.getByText('Mark as sent'))

      expect(mockMarkPOSent).toHaveBeenCalledWith('po-1')
    })

    it('shows createBill with live unbilledCount in Cmd+K when unbilledCount > 0', () => {
      vi.mocked(purchaseOrdersApi.usePurchaseOrder).mockReturnValue({
        data: { ...draftPO, status: 'PARTIAL' as const },
        isLoading: false,
      } as unknown as ReturnType<typeof purchaseOrdersApi.usePurchaseOrder>)
      vi.mocked(purchaseInvoicesApi.useUnbilledReceipts).mockReturnValue({
        data: [
          { purchaseOrderNumber: 'PO-2026-0001', quantityPending: 2 },
          { purchaseOrderNumber: 'PO-2026-0001', quantityPending: 1 },
          // Ordered but not delivered: offered on a bill, not counted here (AUT-4594).
          { purchaseOrderNumber: 'PO-2026-0001', quantityPending: 0 },
          { purchaseOrderNumber: 'PO-2026-9999', quantityPending: 4 },
        ],
      } as unknown as ReturnType<typeof purchaseInvoicesApi.useUnbilledReceipts>)

      renderOnRoute('/purchase-orders/po-1')
      expect(screen.getByText('Create bill (2 items)')).toBeInTheDocument()

      fireEvent.click(screen.getByText('Create bill (2 items)'))
      expect(mockNavigate).toHaveBeenCalledWith('/purchase-bills/new?vendorId=vendor-1&poId=po-1')
    })

    it('hides PO actions from Cmd+K when role is TECH', () => {
      authState.role = 'TECH'
      mockSession('TECH')
      vi.mocked(purchaseOrdersApi.usePurchaseOrder).mockReturnValue({
        data: draftPO,
        isLoading: false,
      } as unknown as ReturnType<typeof purchaseOrdersApi.usePurchaseOrder>)

      renderOnRoute('/purchase-orders/po-1')
      expect(screen.queryByText('Mark as sent')).toBeNull()
      expect(screen.queryByText('Receive goods')).toBeNull()
    })

    it('shows vendor actions on /vendors/:id and hides them for TECH', () => {
      vi.mocked(vendorsApi.useVendor).mockReturnValue({
        data: { id: 'vendor-1', name: 'Nordteile GmbH' },
        isLoading: false,
      } as unknown as ReturnType<typeof vendorsApi.useVendor>)

      renderOnRoute('/vendors/vendor-1')
      expect(screen.getByText('Current record')).toBeInTheDocument()
      expect(screen.getByText('+ Import price list')).toBeInTheDocument()
      expect(screen.getByText('Create purchase order')).toBeInTheDocument()
      expect(screen.getByText('Create purchase bill')).toBeInTheDocument()

      cleanup()
      authState.role = 'TECH'
      mockSession('TECH')
      renderOnRoute('/vendors/vendor-1')
      expect(screen.queryByText('+ Import price list')).toBeNull()
      expect(screen.queryByText('Create purchase order')).toBeNull()
    })
  })

  it('lists tyre storage actions with the live due count and opens create from Cmd+K (AUT-706)', () => {
    renderOnRoute('/workshop/tyre-storage')
    expect(screen.getByRole('option', { name: /Export due CSV/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /All sets/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Due for swap \(2\)/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /^Tyre set/ }))
    expect(mockNavigate).toHaveBeenCalledWith('/workshop/tyre-storage?action=tyreSet.create', { replace: true })
  })

  it('offers "Add widget" on the dashboard and opens the source picker through ?action= (AUT-1260)', () => {
    renderOnRoute('/dashboard')
    fireEvent.click(screen.getByRole('option', { name: /Add widget/ }))
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard?action=dashboard.addWidget', { replace: true })
  })

  it('offers showing and hiding the dashboard cards and opens the menu through ?action= (AUT-2851)', () => {
    renderOnRoute('/dashboard')
    fireEvent.click(screen.getByRole('option', { name: /Show or hide cards/ }))
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard?action=dashboard.toggleCards', { replace: true })
  })

  it('offers no card toggle to a role without a fixed card, like the page button (AUT-2851)', () => {
    mockSession('TECH')
    renderOnRoute('/dashboard')
    expect(screen.getByRole('option', { name: /Add widget/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Show or hide cards/ })).not.toBeInTheDocument()
  })

  it('offers "New invoice" on the invoice list and opens the order picker through ?action= (AUT-1593)', () => {
    renderOnRoute('/sales/invoices')
    fireEvent.click(screen.getByRole('option', { name: /New invoice/ }))
    expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices?action=invoice.createFromOrder', { replace: true })
  })

  it('offers "Free invoice" on the invoice list (AUT-3333)', () => {
    renderOnRoute('/sales/invoices')
    fireEvent.click(screen.getByRole('option', { name: /Free invoice/ }))
    expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices?action=invoice.createFree', { replace: true })
  })

  describe('tyre label scan (AUT-1136)', () => {
    const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'

    beforeEach(() => {
      vi.mocked(openTyreLabelScanner).mockClear()
    })

    it('offers "Scan tyre label" on any page with the flag on and opens the sheet', () => {
      mockSession('ADMIN', true)
      renderOnRoute('/workshop/tyre-storage')

      fireEvent.click(screen.getByRole('option', { name: /Scan tyre label/ }))

      expect(openTyreLabelScanner).toHaveBeenCalledWith()
    })

    it('offers no scan action with the flag off', () => {
      mockSession('ADMIN', false)
      renderOnRoute('/workshop/tyre-storage')

      expect(screen.queryByRole('option', { name: /Scan tyre label/ })).not.toBeInTheDocument()
    })

    it('opens the set when a label URL is pasted into the palette input', () => {
      mockSession('ADMIN', true)
      renderOnRoute('/workshop/tyre-storage')
      const url = `https://app.example/workshop/tyre-storage/${SET_ID}`

      fireEvent.paste(screen.getByRole('combobox'), { clipboardData: { getData: () => url } })

      expect(openTyreLabelScanner).toHaveBeenCalledWith(url)
    })

    it('opens the set when a wedge scanner types a code and presses Enter, but not for ordinary text', () => {
      mockSession('ADMIN', true)
      renderOnRoute('/workshop/tyre-storage')
      const input = screen.getByRole('combobox')

      fireEvent.change(input, { target: { value: 'Muster' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(openTyreLabelScanner).not.toHaveBeenCalled()

      fireEvent.change(input, { target: { value: '3F2A9C1E' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(openTyreLabelScanner).toHaveBeenCalledWith('3F2A9C1E')
    })
  })
})
