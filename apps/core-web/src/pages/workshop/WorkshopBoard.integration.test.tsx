import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkshopBoard from './WorkshopBoard'
import { fetchWithAuth } from '@/api/client'
import { accessForRole } from '@/access/test-access'
import { deWorkshop } from '@/test/de-workshop'
import errorsDe from '../../../../../locales/de/errors.json' with { type: 'json' }

vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

/** When set, the board/assign request waits for this promise (the test decides when the server answers). */
let assignGate: Promise<Response> | null = null
/** When set, board/active waits for this promise, so a rollback cannot be mistaken for a refetch. */
let boardGate: Promise<Response> | null = null

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response
}

describe('WorkshopBoard integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    assignGate = null
    boardGate = null

    vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()

      if (url.startsWith('/api/workshop/resources')) {
        return jsonResponse({
          mechanics: [
            { id: 'mech-1', name: 'EmployeeMech', role: 'MECHANIC', isActive: true, sortOrder: 1 },
            { id: 'mech-2', name: 'Demo Mechanic A', role: 'MECHANIC', isActive: true, sortOrder: 2 },
          ],
          bays: [],
        })
      }

      if (url.startsWith('/api/workshop/board/active')) {
        if (boardGate) return boardGate
        return jsonResponse({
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
              partsStatus: 'WAITING',
              tasks: [],
              createdAt: '2026-04-27T00:00:00.000Z',
              updatedAt: '2026-04-27T00:00:00.000Z',
            },
          ],
        })
      }

      if (url === '/api/workshop/board/assign' && init?.method === 'PATCH') {
        if (assignGate) return assignGate
        return jsonResponse({
          id: 'order-1',
          orderNumber: 'WO-2026-0001',
          status: 'INTAKE',
          mechanicId: 'mech-2',
          bayId: null,
          stagingLocationId: null,
          updatedAt: '2026-04-27T00:00:01.000Z',
        })
      }

      return jsonResponse({ message: `Unhandled request: ${url}` }, false, 500)
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('sends mechanicId null to /board/assign when removing the mechanic from the Assign menu', async () => {
    const board = vi.mocked(fetchWithAuth).getMockImplementation()!
    vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
      const res = await board(input, init)
      if (!String(input).startsWith('/api/workshop/board/active')) return res
      const body = (await res.json()) as { data: Array<Record<string, unknown>> }
      return jsonResponse({ data: body.data.map((order) => ({ ...order, mechanicId: 'mech-1' })) })
    })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const assignTrigger = await screen.findByRole('button', {
      name: deWorkshop.orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    fireEvent.keyDown(assignTrigger, { key: 'Enter' })
    expect(screen.queryByTestId('unassign-bay')).toBeNull()
    fireEvent.click(await screen.findByTestId('unassign-mechanic'))

    await waitFor(() => {
      const call = vi
        .mocked(fetchWithAuth)
        .mock.calls.find(([input, init]) => input === '/api/workshop/board/assign' && init?.method === 'PATCH')
      expect(call).toBeDefined()
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ orderId: 'order-1', mechanicId: null, expectedMechanicId: 'mech-1' })
    })
  })

  // AUT-1864: the order number is a real link to the order detail.
  it('renders the order number as a link to the order detail', async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const link = await screen.findByRole('link', { name: 'WO-2026-0001' })
    expect(link).toHaveAttribute('href', '/workshop/orders/order-1')
  })

  it('sends non-null mechanicId to /board/assign when quick-assigning a mechanic', async () => {
    const queryClient = createQueryClient()

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const assignTrigger = await screen.findByRole('button', {
      name: deWorkshop.orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    fireEvent.keyDown(assignTrigger, { key: 'Enter' })
    fireEvent.click(await screen.findByTestId('assign-mechanic-mech-2'))

    await waitFor(() => {
      const assignCall = vi
        .mocked(fetchWithAuth)
        .mock
        .calls
        .find(([input, init]) => input === '/api/workshop/board/assign' && init?.method === 'PATCH')

      expect(assignCall).toBeDefined()
      const requestBody = JSON.parse(String(assignCall?.[1]?.body))
      expect(requestBody).toEqual({
        orderId: 'order-1',
        mechanicId: 'mech-2',
        expectedMechanicId: null,
      })
      expect(requestBody.mechanicId).not.toBeNull()
    })
  })

  // Scenario 4: the move is server-confirmed, so the card stays and shows pending; a 403 shows the permission message.
  it('keeps the card in its column with pending until the server answers, and reports a 403 as a permission error', async () => {
    let answerAssign: (response: Response) => void = () => {}
    assignGate = new Promise<Response>((resolve) => {
      answerAssign = resolve
    })

    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const assignTrigger = await screen.findByRole('button', {
      name: deWorkshop.orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    boardGate = new Promise<Response>(() => {}) // the board is loaded; any refetch from here on never answers
    fireEvent.keyDown(assignTrigger, { key: 'Enter' })
    fireEvent.click(await screen.findByTestId('assign-mechanic-mech-2'))

    const card = 'workshop-order-card-order-1'
    await waitFor(() => {
      expect(screen.getByTestId('board-column-mech-2')).toHaveAttribute('aria-busy', 'true')
    })
    expect(within(screen.getByTestId('board-column-unassigned')).getByTestId(card)).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(within(screen.getByTestId('board-column-mech-2')).queryByTestId(card)).toBeNull()

    answerAssign(jsonResponse({ message: 'Forbidden' }, false, 403))

    await waitFor(() => {
      expect(screen.getByTestId('board-column-mech-2')).not.toHaveAttribute('aria-busy', 'true')
    })
    expect(within(screen.getByTestId('board-column-unassigned')).getByTestId(card)).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith(errorsDe.codes.HTTP_403)
  })

  // AUT-949 Scenario 1: board assign moves the card immediately on confirmation without waiting for refetch and shows a success toast.
  it('moves the card immediately when /board/assign confirms and shows a success toast', async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )

    const assignTrigger = await screen.findByRole('button', {
      name: deWorkshop.orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    boardGate = new Promise<Response>(() => {}) // keep board/active refetch pending to prove the response updates the cache
    fireEvent.keyDown(assignTrigger, { key: 'Enter' })
    fireEvent.click(await screen.findByTestId('assign-mechanic-mech-2'))

    const card = 'workshop-order-card-order-1'
    await waitFor(() => {
      expect(within(screen.getByTestId('board-column-mech-2')).getByTestId(card)).toBeInTheDocument()
    })
    expect(within(screen.getByTestId('board-column-unassigned')).queryByTestId(card)).toBeNull()
    expect(toast.success).toHaveBeenCalledWith(
      'WO-2026-0001 → Demo Mechanic A',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Rückgängig' }) }),
    )
  })

  // AUT-1875: the success toast offers "Rückgängig", which sends the previous assignment (unassigned) back via PATCH.
  it('undo in the toast restores the previous (unassigned) mechanic', async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter><WorkshopBoard /></MemoryRouter>
      </QueryClientProvider>,
    )
    const assignTrigger = await screen.findByRole('button', {
      name: deWorkshop.orderCard.assignAria.replace('{{orderNumber}}', 'WO-2026-0001'),
    })
    fireEvent.keyDown(assignTrigger, { key: 'Enter' })
    fireEvent.click(await screen.findByTestId('assign-mechanic-mech-2'))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('WO-2026-0001 → Demo Mechanic A', expect.objectContaining({ action: expect.anything() })),
    )

    const options = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } }
    options.action.onClick()

    await waitFor(() => {
      const patches = vi
        .mocked(fetchWithAuth)
        .mock.calls.filter(([url, init]) => url === '/api/workshop/board/assign' && init?.method === 'PATCH')
      expect(patches).toHaveLength(2)
      expect(JSON.parse(patches[1][1]?.body as string)).toEqual({ orderId: 'order-1', mechanicId: null, expectedMechanicId: 'mech-2' })
    })
  })
})
