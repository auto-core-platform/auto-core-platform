import { act, cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkshopOrderList from './WorkshopOrderList'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'

const list = deWorkshop.orders.list

vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return {
    ...actual,
    useWorkshopOrders: vi.fn(),
    useWorkshopOrder: vi.fn(() => ({ data: undefined, isLoading: false })),
    useGenerateWorkshopPdf: vi.fn(() => ({ mutateAsync: vi.fn() })),
  }
})
const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ claims: { role: 'ADMIN' } }),
}))
const tableProps = vi.hoisted(() => ({ last: {} as Record<string, unknown> }))
vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: (props: Record<string, unknown>) => {
    tableProps.last = props
    return null
  },
}))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: () => null,
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

function renderList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workshop/orders']}>
        <Routes>
          <Route path="/workshop/orders" element={<WorkshopOrderList />} />
          <Route path="/workshop/pick-list" element={<h1>Pick list route</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopOrderList parts pick queue button', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    accessRole.role = 'ADMIN'
    asMock(workshopApi.useWorkshopOrders).mockReturnValue({ data: undefined, isLoading: false })
  })

  afterEach(() => {
    cleanup()
  })

  it.each([
    ['ADMIN', true],
    ['SALES', true],
    ['ACCOUNTING', false],
  ] as const)('shows the new-order button for %s: %s (AUT-2406)', (role, shown) => {
    accessRole.role = role
    renderList()

    if (shown) expect(screen.getByRole('button', { name: list.newOrder })).toBeInTheDocument()
    else expect(screen.queryByRole('button', { name: list.newOrder })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: list.partsPickQueue })).toBeInTheDocument()
  })

  it('labels the header link "Parts pick queue" and points it at the pick list (open in new tab works)', () => {
    renderList()

    expect(screen.getByRole('link', { name: list.partsPickQueue })).toHaveAttribute('href', '/workshop/pick-list')
  })

  it('shows the button description as a tooltip when the button gets keyboard focus', async () => {
    renderList()

    act(() => screen.getByRole('link', { name: list.partsPickQueue }).focus())

    expect(await screen.findByRole('tooltip')).toHaveTextContent(list.partsPickHint)
  })

  it('opens the pick list route when the link is activated', async () => {
    renderList()

    act(() => screen.getByRole('link', { name: list.partsPickQueue }).click())

    expect(await screen.findByRole('heading', { name: 'Pick list route' })).toBeInTheDocument()
  })
})

describe('WorkshopOrderList search (AUT-4024)', () => {
  beforeEach(() => {
    asMock(workshopApi.useWorkshopOrders).mockReturnValue({ data: undefined, isLoading: false })
  })

  afterEach(() => {
    cleanup()
  })

  it('offers "Meinten Sie" with similar customers, applied as a list search', () => {
    renderList()

    expect(tableProps.last).toMatchObject({ suggestionType: 'customer', suggestionsApplySearch: true })
  })
})
