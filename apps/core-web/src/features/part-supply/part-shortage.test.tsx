import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import type { PartLineStock, PartSupplyLine } from '@/api/part-supply'
import { LineSuggestions } from '@/components/workshop/LineSuggestions'
import { TaskLineRow } from '@/components/workshop/TaskLineRow'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PartSupplyProvider } from './PartSupplyProvider'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const fetchMock = vi.mocked(fetchWithAuth)
const GRAZ = [{ site_id: 'site-grz', site_code: 'GRZ', site_name: 'Graz', quantity_available: 6 }]

function answer(stock: PartLineStock[], lines: PartSupplyLine[] = [], otherSites: Response | null = null) {
  const missingLineIds = stock.filter((line) => line.state !== 'RESERVED').map((line) => line.lineId)
  fetchMock.mockImplementation(async (url) => {
    const path = String(url)
    if (path.includes('stock-other-sites')) return otherSites?.clone() ?? new Response(JSON.stringify(GRAZ))
    if (path.endsWith('/part-supply')) return new Response(JSON.stringify({ lines, missingLineIds, stock }))
    if (path.endsWith('/api/workshop/orders/o1')) return new Response(JSON.stringify({ id: 'o1', order_number: 'WO-2026-0059', tasks: [] }))
    return new Response('[]')
  })
}

const baseItem = {
  id: 'line-1',
  type: 'PART',
  itemNo: 'AF-1012-HEL',
  description: 'Luftfilter',
  qty: 1,
  unitPrice: 20,
  catalogItemId: 'cat-1',
  unit: 'pcs',
  partExecutionStatus: 'PENDING_PICK',
  blocksCompletion: false,
} as TaskLineItem

const noError = { fieldError: () => undefined, refusedValue: () => undefined, dismiss: () => {} } as never
const updates = { onRemove() {}, onQuantity() {}, pendingQuantity: () => undefined, onUnitPrice() {}, onDiscount() {}, onVat() {}, onBearer() {}, onActualHours() {}, onDescription() {} }
const arrangement = { canCopy: false, canMoveUp: false, canMoveDown: false, copy() {}, move() {} }
const marks = { canToggleFree: false, toggleFree() {}, confirmFitment() {}, pending: false }

function renderRow(readOnly = false, item: TaskLineItem = baseItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PartSupplyProvider kind="workshop" orderId="o1">
          <TaskLineRow item={item} readOnly={readOnly} orderId="o1" taskId="t1" taskCostBearer="CUSTOMER" lineError={noError} updates={updates} merged={false} mixedVat={false} arrangement={arrangement} marks={marks} />
        </PartSupplyProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const stock = (state: PartLineStock['state'], missingQty: number, openTransfers: PartLineStock['openTransfers'] = []): PartLineStock => ({
  lineId: 'line-1',
  state,
  missingQty,
  openTransfers,
})

/** Opens the real transfer dialog from the line. */
async function openTransfer() {
  fireEvent.click(await screen.findByRole('button', { name: 'Luftfilter aus Graz umlagern' }))
  return within(await screen.findByRole('dialog'))
}

beforeEach(() => {
  authRole.role = 'SALES'
  fetchMock.mockReset()
})
afterEach(cleanup)

describe('part without free stock on the order line (AUT-4057)', () => {
  it('WHEN nothing is free THEN the line says how much is missing, where stock is and how to get it', async () => {
    answer([stock('MISSING', 1)])
    renderRow()

    expect(await screen.findByText('Graz 6 frei')).toBeInTheDocument()
    expect(screen.getByText('Fehlt 1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Fehlteil Luftfilter bestellen' })).toHaveAttribute('href', '/purchase-orders/shortages?order=o1')
    const dialog = await openTransfer()
    expect(await dialog.findByText('WO-2026-0059')).toBeInTheDocument()
    expect(dialog.queryByText('o1')).toBeNull()
    expect(dialog.getByDisplayValue('1')).toBeInTheDocument()
  })

  it('WHEN a litre part is short by three decimals THEN the dialog is prefilled with a comma, not read as thousands', async () => {
    answer([stock('MISSING', 4.625)])
    renderRow(false, { ...baseItem, unit: 'l' })

    const dialog = await openTransfer()

    expect(dialog.getByDisplayValue('4,625')).toBeInTheDocument()
  })

  it('WHEN only part of the quantity is covered THEN the line says "Teilweise" with the missing quantity', async () => {
    answer([stock('PARTIAL', 947)])
    renderRow()

    expect(await screen.findByText('Teilweise · fehlt 947')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Fehlteil Luftfilter bestellen' })).toBeInTheDocument()
  })

  it('WHEN the quantity is held for the line THEN it says "Reserviert" and offers nothing to get', async () => {
    answer([stock('RESERVED', 0)])
    renderRow()

    expect(await screen.findByText('Reserviert')).toBeInTheDocument()
    expect(screen.queryByTestId('line-shortage')).toBeNull()
  })

  it('WHEN the missing part is already ordered THEN no second order is offered', async () => {
    const order = { purchaseOrderId: 'po-1', orderNumber: 'PO-1', vendorName: 'Hella', expectedDate: null, overdue: false }
    answer([stock('MISSING', 1)], [{ lineId: 'line-1', orders: [order], transfers: [] }])
    renderRow()

    expect(await screen.findByText('Bestellt')).toBeInTheDocument()
    expect(screen.queryByTestId('line-shortage')).toBeNull()
  })

  it.each([
    ['REQUESTED', 'Umlagerung angefragt aus Graz'],
    ['APPROVED', 'Umlagerung freigegeben aus Graz'],
  ] as const)('WHEN a transfer is %s THEN the line names it and offers no second request', async (status, words) => {
    answer([stock('MISSING', 1, [{ transferId: 'tr-1', transferNumber: 'TR-0007', fromSiteName: 'Graz', status }])])
    renderRow()

    expect(await screen.findByText(words)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'TR-0007' })).toHaveAttribute('href', '/stock-transfers/tr-1')
    expect(screen.queryByTestId('line-shortage')).toBeNull()
  })

  it('WHEN a transfer is shipped THEN the line says it is on the way and offers no second request', async () => {
    const shipped = { transferId: 'tr-1', transferNumber: 'TR-0007', fromSiteName: 'Graz', neededBy: null }
    answer(
      [stock('MISSING', 1, [{ transferId: 'tr-1', transferNumber: 'TR-0007', fromSiteName: 'Graz', status: 'SHIPPED' }])],
      [{ lineId: 'line-1', orders: [], transfers: [shipped] }],
    )
    renderRow()

    expect(await screen.findByText('Unterwegs aus Graz')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'TR-0007' })).toHaveLength(1)
    expect(screen.queryByTestId('line-shortage')).toBeNull()
  })

  it('WHEN the line is read only THEN it says what is missing without any step', async () => {
    answer([stock('MISSING', 1)])
    renderRow(true)

    expect(await screen.findByText('Fehlt 1')).toBeInTheDocument()
    expect(screen.queryByTestId('line-shortage')).toBeNull()
  })

  it('WHEN the role may neither order nor transfer THEN neither step shows', async () => {
    authRole.role = 'ACCOUNTING'
    answer([stock('MISSING', 1)])
    renderRow()

    expect(await screen.findByText('Fehlt 1')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /bestellen/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /umlagern/ })).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('stock-other-sites'))).toBe(false)
  })

  it('WHEN no other site has free stock THEN only ordering is offered', async () => {
    answer([stock('MISSING', 1)], [], new Response('[]'))
    renderRow()

    expect(await screen.findByRole('link', { name: 'Fehlteil Luftfilter bestellen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /umlagern/ })).toBeNull()
  })

  it('WHEN the other sites cannot be read THEN the line says so', async () => {
    answer([stock('MISSING', 1)], [], new Response('{}', { status: 500 }))
    renderRow()

    expect(await screen.findByRole('alert')).toHaveTextContent('Andere Standorte nicht geladen.')
  })
})

describe('free stock in the line search (AUT-4057)', () => {
  it('WHEN all stock of a part is reserved THEN the hit says "frei 0 von 44"', () => {
    const part = { id: 'p1', catalogItemId: 'p1', supplierPartNumber: 'WB-1034-BOS', oemNumber: null, description: 'Wischerblatt', brand: 'Bosch', quantityOnHand: 44, quantityFree: 0, binLocation: null, costPrice: null, retailPrice: 9 }
    render(<LineSuggestions id="list" text="WB" state="ready" options={[{ kind: 'part', key: 'part-p1', part }]} activeIndex={0} onPick={() => {}} onRetry={() => {}} onSearch={() => {}} />)

    expect(screen.getByRole('option')).toHaveTextContent('frei 0 von 44')
  })
})
