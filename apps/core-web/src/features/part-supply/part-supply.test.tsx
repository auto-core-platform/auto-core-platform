import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import type { PartSupplyKind, PartSupplyLine, PartSupplyOrder } from '@/api/part-supply'
import type { WorkshopOrder } from '@/api/types'
import { PartsCard } from '@/pages/workshop/components/WorkshopOrderSide'
import { useWorkshopOrderStep } from '@/pages/workshop/hooks/useWorkshopOrderStep'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LineSupplyInfo } from './LineSupplyInfo'
import { markAfterPromised } from './mark-after-promised'
import { partLinesRevision } from './part-lines-revision'
import { PartSupplyLoadError } from './PartSupplyLoadError'
import { PartSupplyProvider } from './PartSupplyProvider'
import { supplyHeadline } from './supply-headline'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/components/workshop/MechanicFindingAdvisorPanel', () => ({ useOrderMechanicFindings: () => ({ data: [], isLoading: false }) }))
vi.mock('@/api/workshop-check-in', () => ({ useWorkshopCheckIn: () => ({ isSuccess: true, data: { status: 'COMPLETED' } }) }))
vi.mock('@/api/workshop-estimates', async () => ({
  ...(await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')),
  useWorkshopOrderEstimate: () => ({ data: null, isLoading: false }),
}))

const fetchMock = vi.mocked(fetchWithAuth)
const answer = (lines: PartSupplyLine[], missingLineIds = ['line-1']) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ lines, missingLineIds, stock: [] })))

const purchase = (over: Partial<PartSupplyOrder> = {}): PartSupplyOrder => ({
  purchaseOrderId: 'po-1',
  orderNumber: 'PO-2026-0007',
  vendorName: 'Hella',
  expectedDate: '2026-12-24',
  overdue: false,
  ...over,
})
const supply = (orders: PartSupplyOrder[], transfers: PartSupplyLine['transfers'] = [], lineId = 'line-1'): PartSupplyLine => ({
  lineId,
  orders,
  transfers,
})

const task = (...statuses: string[]) => ({
  status: 'IN_PROGRESS',
  lineItems: statuses.map((partExecutionStatus, index) => ({ id: `line-${index + 1}`, type: 'PART', partExecutionStatus })),
})

/** What the order waits for, as the footer says it under the main action. */
function OrderReason({ order }: { order: WorkshopOrder }) {
  return <p data-testid="order-next-step">{useWorkshopOrderStep(order, null).text}</p>
}

function renderSupply(kind: PartSupplyKind = 'workshop', promisedAt: string | null = null) {
  const order = { id: 'o1', status: 'IN_PROGRESS', tasks: [task('REQUESTED')] } as unknown as WorkshopOrder
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (promised: string | null) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PartSupplyProvider kind={kind} orderId="o1" promisedAt={promised}>
          <OrderReason order={order} />
          <PartsCard order={order} />
          <PartSupplyLoadError />
          <LineSupplyInfo lineId="line-1" />
        </PartSupplyProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree(promisedAt))
  return { promise: (promised: string | null) => view.rerender(tree(promised)) }
}

const header = () => screen.getByTestId('order-next-step')

beforeEach(() => {
  authRole.role = 'SALES'
  fetchMock.mockReset()
})
afterEach(cleanup)

describe('part supply on an order (AUT-3297)', () => {
  it('shows supplier, order number and day on the line, with one link to the order, and the day in the header', async () => {
    answer([supply([purchase()])])
    renderSupply()

    const line = await screen.findByTestId('line-supply')
    expect(line).toHaveTextContent('Bestellt bei Hella·PO-2026-0007·kommt Do., 24.12.')
    expect(line).not.toHaveClass('text-destructive')
    expect(screen.getByRole('link', { name: 'PO-2026-0007' })).toHaveAttribute('href', '/purchase-orders/po-1')
    expect(header()).toHaveTextContent('Wartet auf 1 Teil · 24.12.')
    expect(fetchMock).toHaveBeenCalledWith('/api/workshop/orders/o1/part-supply')
  })

  it('says when the order has no day and leaves the header without one', async () => {
    answer([supply([purchase({ expectedDate: null })])])
    renderSupply()

    expect(await screen.findByTestId('line-supply')).toHaveTextContent('kein Termin')
    expect(header().textContent).toBe('Wartet auf 1 Teil')
  })

  it.each([
    [{ overdue: true }, null, 'überfällig'],
    [{}, '2026-12-23T15:00:00.000Z', 'nach Zusage'],
  ])('marks %o with pickup promised %s red on the line and in the parts card, and says it in the header', async (over, promisedAt, word) => {
    answer([supply([purchase(over)])])
    renderSupply('workshop', promisedAt)

    const line = await screen.findByTestId('line-supply')
    expect(line).toHaveTextContent(word)
    expect(line).toHaveClass('text-destructive')
    expect(header()).toHaveTextContent(`Wartet auf 1 Teil · 24.12. · ${word}`)
    expect(within(screen.getByTestId('order-parts-card')).getByText(/Wartet auf 1 Teil/)).toHaveClass('text-destructive')
  })

  it('moves the mark on line and header when the promised pickup changes, without loading again', async () => {
    answer([supply([purchase()])])
    const view = renderSupply('workshop', '2026-12-23T15:00:00.000Z')
    const line = await screen.findByTestId('line-supply')
    expect(line).toHaveTextContent('nach Zusage')

    view.promise('2026-12-28T15:00:00.000Z')
    expect(line).not.toHaveTextContent('nach Zusage')
    expect(line).not.toHaveClass('text-destructive')
    expect(header().textContent).toBe('Wartet auf 1 Teil · 24.12.')

    view.promise('2026-12-22T15:00:00.000Z')
    expect(line).toHaveTextContent('nach Zusage')
    expect(header()).toHaveTextContent('Wartet auf 1 Teil · 24.12. · nach Zusage')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows a shipped transfer with its origin, number and needed-by day', async () => {
    answer([supply([], [{ transferId: 'tr-1', transferNumber: 'TR-0001', fromSiteName: 'Wien', neededBy: '2026-12-24' }])])
    renderSupply()

    expect(await screen.findByTestId('line-supply')).toHaveTextContent('Unterwegs aus Wien·TR-0001·benötigt bis Do., 24.12.')
    expect(screen.getByRole('link', { name: 'TR-0001' })).toHaveAttribute('href', '/stock-transfers/tr-1')
  })

  it('shows numbers as text to members who may not open purchasing', async () => {
    authRole.role = 'ACCOUNTING'
    answer([supply([purchase()])])
    renderSupply()

    expect(await screen.findByTestId('line-supply')).toHaveTextContent('PO-2026-0007')
    expect(screen.queryByRole('link', { name: 'PO-2026-0007' })).toBeNull()
  })

  it('shows nothing when nothing is on order', async () => {
    answer([])
    renderSupply('sales')

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sales-orders/o1/part-supply'))
    expect(screen.queryByTestId('line-supply')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(header().textContent).toBe('1 Teil offen')
  })

  it('says to pick the part that lies on the shelf', async () => {
    answer([], [])
    renderSupply()
    await waitFor(() => expect(header().textContent).toBe('1 Teil kommissionieren'))
  })

  it('says that the days did not load and loads them again', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }))
    renderSupply()

    expect(await screen.findByRole('alert')).toHaveTextContent('Liefertermine nicht geladen.')
    expect(header().textContent).toBe('1 Teil offen')
    answer([supply([purchase()])])
    fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }))

    expect(await screen.findByTestId('line-supply')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('reload after a part line changes (AUT-4742)', () => {
  const tasks = (partExecutionStatus: string, qty: number) =>
    [{ status: 'IN_PROGRESS', lineItems: [{ id: 'line-1', type: 'PART', partExecutionStatus, qty }] }] as unknown as WorkshopOrder['tasks']

  it.each([
    ['status', tasks('PENDING_PICK', 1)],
    ['quantity', tasks('REQUESTED', 3)],
  ])('asks again when the %s changes and says "open" until the answer is there', async (_name, changed) => {
    answer([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const tree = (list: WorkshopOrder['tasks']) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <PartSupplyProvider kind="workshop" orderId="o1" revision={partLinesRevision(list)}>
            <OrderReason order={{ id: 'o1', status: 'IN_PROGRESS', tasks: list } as unknown as WorkshopOrder} />
          </PartSupplyProvider>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const view = render(tree(tasks('REQUESTED', 1)))
    await waitFor(() => expect(header().textContent).toBe('Wartet auf 1 Teil'))

    let respond: (response: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (respond = resolve)))
    view.rerender(tree(changed))
    expect(header().textContent).toBe('1 Teil offen')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    respond(new Response(JSON.stringify({ lines: [], missingLineIds: [], stock: [] })))
    await waitFor(() => expect(header().textContent).toBe('1 Teil kommissionieren'))
  })
})

describe('markAfterPromised', () => {
  const marked = (promisedAt: string | null, expectedDate: string | null = '2026-12-24') =>
    markAfterPromised(supply([purchase({ expectedDate })]), promisedAt).orders[0]?.afterPromised

  it('compares with the Vienna day of the promised pickup', () => {
    // 23:30 UTC on the 23rd is already the 24th in Vienna: not late.
    expect(marked('2026-12-23T23:30:00.000Z')).toBe(false)
    expect(marked('2026-12-23T15:00:00.000Z')).toBe(true)
  })

  it('marks nothing without a promise or a delivery day', () => {
    expect(marked(null)).toBe(false)
    expect(marked('2026-12-23T15:00:00.000Z', null)).toBe(false)
  })
})

describe('supplyHeadline', () => {
  const lines = (...entries: PartSupplyLine[]) => new Map(entries.map((entry) => [entry.lineId, markAfterPromised(entry, null)]))
  const later = supply([purchase({ expectedDate: '2026-12-29' })], [], 'line-2')

  const missing = (...ids: string[]) => new Set(ids)

  it('takes the last day of all ordered parts', () => {
    expect(supplyHeadline(missing('line-1', 'line-2'), lines(supply([purchase()]), later))?.date).toBe('2026-12-29')
  })

  it('has no day while a missing part is not ordered, and ignores parts that are not missing', () => {
    expect(supplyHeadline(missing('line-1', 'line-2'), lines(supply([purchase()])))?.date).toBeNull()
    expect(supplyHeadline(missing('line-1'), lines(supply([purchase()]), later))?.date).toBe('2026-12-24')
    expect(supplyHeadline(missing(), lines(supply([purchase()])))).toBeNull()
  })
})
