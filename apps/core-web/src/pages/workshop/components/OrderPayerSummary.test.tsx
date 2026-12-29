import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OrderCostBearerSummary, WorkshopOrder } from '@/api/types'
import { canCloseWorkOrderWithoutInvoice, type WorkOrderDetailRecord } from '@/features/actions/work-order-detail-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { OrderPayerSummary } from './OrderPayerSummary'

const state = vi.hoisted(() => ({ summary: undefined as unknown, enabled: false }))

vi.mock('@/api/order-cost-bearers', () => ({
  useOrderCostBearers: (_id: string, _signature: string, enabled: boolean) => {
    state.enabled = enabled
    return { data: enabled ? state.summary : undefined }
  },
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ permissions: new Set(['finance.settings.update']) }) }))
vi.mock('@/features/actions/action-role-predicates', async (importActual) => ({
  ...(await importActual<typeof import('@/features/actions/action-role-predicates')>()),
  canOpenBackOfficeDetail: () => true,
}))
vi.mock('./WorkOrderDetailActionButton', () => ({
  WorkOrderDetailActionButton: (props: { page: { requestCloseWithoutInvoice: () => void } }) => (
    <button type="button" onClick={props.page.requestCloseWithoutInvoice}>
      close
    </button>
  ),
}))

registerGermanUiForTests()

const texts = deWorkshop.orderPayers
const group = (cost_bearer: 'CUSTOMER' | 'WARRANTY', names: string[], missing = false) => ({
  cost_bearer,
  total_net: '1.00',
  total_tax: '0.20',
  total_gross: '1.20',
  payer_missing: missing,
  payer_names: names,
})
const summary = (extra: Partial<OrderCostBearerSummary>): OrderCostBearerSummary => ({
  split_invoicing: true,
  groups: [],
  internal_net: null,
  warranty_lines_without_claim: 0,
  recall_tasks_without_payer: [],
  ...extra,
})

const customer = { first_name: 'Maria', last_name: 'Muster' }
const order = (status: string, costBearer = 'CUSTOMER') =>
  ({ id: 'wo-1', status, customer, invoices: [], tasks: [{ id: 't1', cost_bearer: costBearer, lineItems: [{ id: 'l1' }] }] }) as unknown as WorkshopOrder

const close = { isOpen: false, setOpen: vi.fn(), request: vi.fn(), confirm: vi.fn(), isPending: false }

const show = (value: WorkshopOrder, closeState = close) =>
  render(
    <MemoryRouter>
      <OrderPayerSummary order={value} actionBinding={{ record: value } as never} close={closeState} />
    </MemoryRouter>,
  )

beforeEach(() => {
  state.summary = summary({})
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('OrderPayerSummary (AUT-3911)', () => {
  it('WHEN an order is ready for billing THEN it names each payer and the missing one with the settings link', () => {
    state.summary = summary({
      groups: [group('CUSTOMER', ['Maria Muster']), group('WARRANTY', [], true)],
      warranty_lines_without_claim: 2,
    })
    show(order('COMPLETED', 'WARRANTY'))
    const box = screen.getByTestId('order-payer-summary')
    expect(box).toHaveTextContent('Kunde: Maria Muster')
    expect(box).toHaveTextContent(`Garantie: ${texts.unknown}`)
    expect(screen.getByTestId('order-open-points')).toHaveTextContent('Zahler fehlt für Garantie')
    expect(screen.getByTestId('order-open-points')).toHaveTextContent('Garantiepositionen ohne Antrag: 2')
    expect(screen.getByRole('link', { name: deWorkshop.whoPays.settingsLink })).toBeInTheDocument()
  })

  it('WHEN only the customer pays THEN the order names the customer without reading the split', () => {
    show(order('COMPLETED'))
    expect(state.enabled).toBe(false)
    expect(screen.getByTestId('order-payer-summary')).toHaveTextContent('Kunde: Maria Muster')
    expect(screen.queryByTestId('order-open-points')).toBeNull()
    expect(screen.queryByRole('button', { name: 'close' })).toBeNull()
  })

  it('WHEN another invoice recipient is set THEN the recipient is named', () => {
    show({ ...order('COMPLETED'), bill_to_customer_id: 'ins', bill_to_customer: { company_name: 'Muster Versicherung', type: 'BUSINESS' } } as never)
    expect(screen.getByTestId('order-payer-summary')).toHaveTextContent('Muster Versicherung')
  })

  it('WHEN split invoicing is off but a task has another bearer THEN only the customer is named', () => {
    state.summary = summary({ split_invoicing: false })
    show(order('COMPLETED', 'WARRANTY'))
    expect(screen.getByTestId('order-payer-summary')).toHaveTextContent('Kunde: Maria Muster')
    expect(screen.queryByTestId('order-open-points')).toBeNull()
  })

  it('WHEN split invoicing is off THEN internal work is not offered for closing', () => {
    state.summary = summary({ split_invoicing: false })
    show(order('COMPLETED', 'INTERNAL'))
    expect(screen.queryByRole('button', { name: 'close' })).toBeNull()
  })

  it('WHEN all work is internal THEN it offers closing without an invoice after a confirmation', () => {
    state.summary = summary({ internal_net: '50.00' })
    show(order('COMPLETED', 'INTERNAL'))
    expect(screen.getByTestId('order-payer-summary')).toHaveTextContent(texts.onlyInternal)
    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    expect(close.request).toHaveBeenCalled()
    cleanup()
    show(order('COMPLETED', 'INTERNAL'), { ...close, isOpen: true })
    fireEvent.click(screen.getByRole('button', { name: texts.confirm }))
    expect(close.confirm).toHaveBeenCalled()
  })

  it('WHEN the order is invoiced or a running customer order THEN nothing is read or shown', () => {
    show(order('INVOICED', 'WARRANTY'))
    expect(screen.queryByTestId('order-payer-summary')).toBeNull()
    expect(state.enabled).toBe(false)
    cleanup()
    show(order('IN_PROGRESS'))
    expect(state.enabled).toBe(false)
  })

  it('offers closing without invoice only for a completed order with nothing but internal lines', () => {
    const record = (status: string, bearer: string, lines = [{ id: 'l1' }]) =>
      ({ id: 'wo', status, tasks: [{ id: 't', title: 'x', cost_bearer: bearer, lineItems: lines }] }) as unknown as WorkOrderDetailRecord
    expect(canCloseWorkOrderWithoutInvoice(record('COMPLETED', 'INTERNAL'))).toBe(true)
    expect(canCloseWorkOrderWithoutInvoice(record('IN_PROGRESS', 'INTERNAL'))).toBe(false)
    expect(canCloseWorkOrderWithoutInvoice(record('COMPLETED', 'CUSTOMER'))).toBe(false)
    expect(canCloseWorkOrderWithoutInvoice(record('COMPLETED', 'INTERNAL', []))).toBe(false)
    expect(
      canCloseWorkOrderWithoutInvoice(record('COMPLETED', 'INTERNAL', [{ id: 'l1', costBearer: 'CUSTOMER' } as never])),
    ).toBe(false)
  })
})
