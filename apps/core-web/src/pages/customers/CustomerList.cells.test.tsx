import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import CustomerList from './CustomerList'
import * as customersApi from '@/api/customers'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import type { Customer } from '@/api/types'

vi.mock('@/api/customers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/customers')>()
  return {
    ...actual,
    useCustomers: vi.fn(),
    useCustomer: vi.fn(),
    useCreateCustomer: vi.fn(),
    useDeleteCustomer: vi.fn(),
  }
})
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/components/customers/CustomerDialog', () => ({
  CustomerDialog: ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) =>
    open ? (
      <div role="dialog">
        <span>create-customer</span>
        <button type="button" onClick={() => onOpenChange(false)}>
          close-create-dialog
        </button>
      </div>
    ) : null,
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const customer: Customer = {
  id: 'cust-1',
  type: 'COMPANY',
  company_name: 'Example GmbH',
  first_name: 'Erika',
  last_name: 'Example',
  email: 'contact@example.test',
  phone: '+43 1 234',
  address_city: 'Wien',
  address_country: 'AT',
}

function UrlSearchProbe() {
  const location = useLocation()
  return <span data-testid="url-search">{location.search}</span>
}

/** A non-cursor sort keeps the paged offset list this test mocks (AUT-957). */
const OFFSET_LIST = '/customers?page=2&sortField=last_name&sortDirection=asc'

function listTree(queryClient: QueryClient, initialEntry = OFFSET_LIST) {
  return (
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route
                path="/customers"
                element={
                  <>
                    <UrlSearchProbe />
                    <CustomerList />
                    <EntityActionConfirmHost />
                  </>
                }
              />
              <Route path="/customers/:id" element={<h1>Full customer page</h1>} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>
  )
}

describe('CustomerList cells', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(customersApi.useCustomers).mockImplementation(() => ({
      data: { data: [customer], meta: { pageCount: 1 } },
      isLoading: false,
      isError: false,
    }))
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    asMock(customersApi.useDeleteCustomer).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(customersApi.useCreateCustomer).mockReturnValue({ mutateAsync: vi.fn() })
  })

  // DataTable mounts `cell` as a component. A new cell function per render remounted every cell
  // on unrelated re-renders, which closed tooltips, dropped focus and broke the 375px e2e tests.
  it('keeps the cell DOM nodes when the list re-renders', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { rerender } = render(listTree(queryClient))
    const email = screen.getByText('contact@example.test')
    const name = screen.getAllByText('Example GmbH')[0]

    rerender(listTree(queryClient))

    expect(screen.getByText('contact@example.test')).toBe(email)
    expect(screen.getAllByText('Example GmbH')[0]).toBe(name)
    expect(email.isConnected).toBe(true)
  })
})
