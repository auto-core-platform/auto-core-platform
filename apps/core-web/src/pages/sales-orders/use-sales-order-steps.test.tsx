import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { downloadSalesOrderDocument } from '@/api/sales-order-documents'
import type { SalesOrder } from '@/api/types'
import { buildPaletteContextSection } from '@/components/global-search/build-palette-context-section'
import { RecordPage } from '@/components/page/RecordPage'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createSalesOrderHandOverAction } from '@/features/actions/sales-order-row-actions'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'
import { useBlockedRecordActions, useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { triggerBlobDownload } from '@/lib/download'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import { SalesOrderPickAllButton } from './SalesOrderPickAllButton'
import type { SalesOrderMainActionKind } from './sales-order-main-action'
import { useSalesOrderSteps } from './use-sales-order-steps'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useRetryAccess: () => vi.fn(), useAccess: () => mocks.access }))
vi.mock('@/api/sales-order-documents', () => ({ downloadSalesOrderDocument: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const PICK_LIST = 'Kommissionierschein drucken'
const DELIVERY_NOTE = 'Lieferschein drucken'
const CONFIRMATION = 'Auftragsbestätigung drucken'

const order = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'so-1',
    order_number: 'SO-2026-0149',
    status: 'CONFIRMED',
    scanner_number: 'S:SO-2026-0149',
    customer: { email: null },
    items: [{ id: 'line-1', is_labor: false }],
    ...overrides,
  }) as unknown as SalesOrder

const checkout = { reason: null } as unknown as Parameters<typeof useSalesOrderSteps>[1]['checkout']

const runHandOver = vi.fn()

/** The title line with the steps of the order. */
function Page({ value, busy = false, main = 'createInvoice' }: { value: SalesOrder; busy?: boolean; main?: SalesOrderMainActionKind }) {
  const { actions, documentsExtra } = useSalesOrderSteps(value, {
    next: { main, beside: null, reason: null },
    checkout,
    handOver: {
      action: createSalesOrderHandOverAction(i18n.getFixedT('de', 'sales')),
      record: value, context: { run: runHandOver }, access: mocks.access, opening: false, opened: null, close: vi.fn(),
    },
    pending: false,
    editorBlocked: false,
    busy,
    advancing: false,
    onCreateInvoice: vi.fn(),
    onCreatePartialInvoice: vi.fn(),
  })
  return <RecordPage back={{ to: '/sales-orders', label: 'back' }} title={value.order_number} status={value.status} statusLabel="Status" actions={actions} documentsExtra={documentsExtra}>lines</RecordPage>
}
const show = (value: SalesOrder, busy = false, main?: SalesOrderMainActionKind) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><Page value={value} busy={busy} main={main} /></MemoryRouter>
    </QueryClientProvider>,
  )

const documentsButton = () => screen.queryByRole('button', { name: deCommon.recordPage.documents })
const openMenu = (name = 'Belege') => fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
const choose = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }))
const entries = () => screen.queryAllByRole('menuitem').map((item) => item.textContent)

beforeEach(async () => {
  await changeUiLanguage('de')
  mocks.access = accessForRole('SALES')
  vi.mocked(downloadSalesOrderDocument).mockReset().mockResolvedValue(new Blob(['pdf']))
  vi.mocked(triggerBlobDownload).mockReset()
})
afterEach(cleanup)

describe('sales order print menu (AUT-3371)', () => {
  it.each([
    [PICK_LIST, 'pick-list'],
    [DELIVERY_NOTE, 'delivery-note'],
    [CONFIRMATION, 'order-confirmation'],
  ])('WHEN "%s" is chosen THEN that PDF is downloaded', async (label, kind) => {
    show(order())

    openMenu()
    choose(label)

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    expect(downloadSalesOrderDocument).toHaveBeenCalledWith('so-1', kind)
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), `${kind}-SO-2026-0149.pdf`)
  })

  it('WHEN the server refuses THEN a message is shown and nothing is saved', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(downloadSalesOrderDocument).mockRejectedValue(new Error('network'))
    show(order())

    openMenu()
    choose(DELIVERY_NOTE)

    await waitFor(() => expect(error).toHaveBeenCalledWith('Drucken fehlgeschlagen'))
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it.each([
    ['invoiced', { status: 'INVOICED' }, [DELIVERY_NOTE, CONFIRMATION]],
    ['on a draft invoice', { invoice: { id: 'inv-1', status: 'DRAFT' } }, [DELIVERY_NOTE, CONFIRMATION]],
    ['labor only', { items: [{ id: 'l', is_labor: true }] }, [CONFIRMATION]],
  ])('WHEN the order is %s THEN only the fitting documents are offered', async (_name, overrides, expected) => {
    show(order(overrides))

    openMenu()

    expect(entries()).toEqual(expected)
  })

  it.each([
    ['cancelled', 'SALES', { status: 'CANCELLED', scanner_number: null }],
    ['without lines', 'SALES', { items: [], scanner_number: null }],
    ['still a quote', 'SALES', { status: 'QUOTE' }],
    ['a rejected quote', 'SALES', { status: 'QUOTE_REJECTED' }],
    ['opened by a mechanic', 'TECH', { scanner_number: null }],
  ] as const)('WHEN the order is %s THEN there is no print button', (_name, role, overrides) => {
    mocks.access = accessForRole(role)

    show(order(overrides))

    expect(documentsButton()).not.toBeInTheDocument()
  })

  it('WHEN the language is English THEN button and entries are English', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('sales')
    show(order())

    openMenu('Documents')

    expect(entries()).toEqual(['Print pick list', 'Print delivery note', 'Print order confirmation'])
  })

  it('WHEN "Lieferschein" is searched in Cmd+K on an order THEN printing it is found and runs', async () => {
    const section = buildPaletteContextSection(
      { entity: 'sales_order', id: 'so-1' },
      accessForRole('SALES'),
      'Lieferschein',
      { salesOrder: order() },
      { nav: i18n.getFixedT('de', 'nav'), sales: i18n.getFixedT('de', 'sales') } as never,
      { salesOrder: { navigate: vi.fn(), onDelete: vi.fn(), t: i18n.getFixedT('de', 'sales') } } as never,
    )

    const found = section?.items ?? []
    expect(found.map((action) => action.label)).toEqual([DELIVERY_NOTE])
    found[0]?.onSelect()
    await waitFor(() => expect(downloadSalesOrderDocument).toHaveBeenCalledWith('so-1', 'delivery-note'))
  })

  it('every print action is a registered Cmd+K action', () => {
    const ids = createSalesOrderPrintActions(i18n.getFixedT('de', 'sales') as TFunction<'sales'>).map((a) => a.id)

    expect(ids).toEqual(['salesOrder.printPickList', 'salesOrder.printDeliveryNote', 'salesOrder.printOrderConfirmation'])
  })
})

describe('handover (AUT-4530)', () => {
  const HAND_OVER = deSales.orders.detail.handOver.action
  const delivery = { id: 'd-1', sales_order_id: 'so-1', delivery_number: 'LS-2026-000001', delivery_date: '2026-11-02', picked_up_by: null }
  const ref = { entity: 'sales_order', id: 'so-1' } as const
  const offeredPrints = () => renderHook(() => useCurrentRecordActions(ref)).result.current.map(({ id }) => id).filter((id) => id.startsWith('salesOrder.print'))

  it.each(['DELIVERED', 'INVOICED', 'CANCELLED'])('WHEN a handed over order is %s THEN only its numbered note prints, also from Cmd+K', async (status) => {
    show(order({ status, delivery, items: [{ id: 'l', is_labor: true }] }))

    expect(offeredPrints()).toEqual(['salesOrder.printDeliveryNote'])
    openMenu()
    expect(entries()).toEqual([DELIVERY_NOTE])
    choose(DELIVERY_NOTE)

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'delivery-note-LS-2026-000001.pdf'))
  })

  it('WHEN a step is running THEN Cmd+K does not offer the numbered note', () => {
    show(order({ status: 'DELIVERED', delivery }), true)
    expect(offeredPrints()).toEqual([])
  })

  it('WHEN another step is the main one THEN an offered handover stands in the menu', () => {
    show(order({ handover_offered: true }), false, 'orderParts')
    openMenu(deSales.orders.detail.moreActions)
    expect(entries()).toContain(HAND_OVER)
    choose(HAND_OVER)
    return waitFor(() => expect(runHandOver).toHaveBeenCalledOnce())
  })

  it('WHEN the handover is the main action THEN the invoice moves to the menu', () => {
    show(order({ handover_offered: true }), false, 'handOver')
    openMenu(deSales.orders.detail.moreActions)
    expect(entries()).toContain(deSales.orders.detail.createInvoice)
    expect(entries()).not.toContain(HAND_OVER)
  })

  it('WHEN the handover is not offered THEN nothing shows it', () => {
    show(order(), false, 'orderParts')
    openMenu(deSales.orders.detail.moreActions)
    expect(entries()).not.toContain(HAND_OVER)
  })
})

describe('Scanner code in the documents menu (AUT-1205, AUT-4741)', () => {
  const NUMBER = 'S:SO-2026-0001'

  it('shows a QR code of the scanner number with the number as text, below the documents', () => {
    show(order({ items: [{ id: 'l', is_labor: true }], scanner_number: NUMBER }))
    openMenu()

    const code = screen.getByTestId('sales-order-barcode')
    expect(screen.getByRole('menuitem', { name: CONFIRMATION }).compareDocumentPosition(code)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByText(deSales.orders.detail.scannerCode)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: NUMBER })).toHaveAttribute('data-qr-value', NUMBER)
    expect(screen.getByText(NUMBER, { selector: 'div' })).toBeInTheDocument()
  })

  it('stays when there is no document to print', () => {
    show(order({ status: 'CANCELLED', scanner_number: NUMBER }))
    openMenu()

    expect(screen.queryAllByRole('menuitem')).toEqual([])
    expect(screen.getByRole('img', { name: NUMBER })).toBeInTheDocument()
  })

  it.each([undefined, 'S:AUFTRAG-Ä'])('shows no code for the scanner number %s', (scanner_number) => {
    show(order({ scanner_number }))
    openMenu()
    expect(screen.queryByTestId('sales-order-barcode')).not.toBeInTheDocument()
    cleanup()

    show(order({ status: 'CANCELLED', scanner_number }))
    expect(documentsButton()).not.toBeInTheDocument()
  })
})

it('while a step of it is running, Cmd+K starts no step of the order', () => {
  show(order(), true)
  const ref = { entity: 'sales_order', id: 'so-1' } as const
  expect(renderHook(() => useCurrentRecordActions(ref)).result.current).toEqual([])
  const blocked = renderHook(() => useBlockedRecordActions(ref)).result.current
  const value = order({ items: [{ id: 'line-1', is_labor: false, catalog_item_id: 'part-1', quantity: 2, picked_quantity: 0 }] })
  const section = (ids: readonly string[]) =>
    buildPaletteContextSection(
      ref, accessForRole('OWNER'), '', { salesOrder: value },
      { nav: i18n.getFixedT('de', 'nav'), sales: i18n.getFixedT('de', 'sales') } as never,
      { salesOrder: { navigate: vi.fn(), t: i18n.getFixedT('de', 'sales') } } as never, [], ids,
    )!.items
  // The search knows steps the title line does not, e.g. "Alles bereitgelegt".
  expect(section([]).find((item) => item.id === ENTITY_ACTION_IDS.salesOrderPick)?.disabled).toBeFalsy()
  expect(section(blocked).map((item) => item.id)).toContain(ENTITY_ACTION_IDS.salesOrderPick)
  expect(section(blocked).every((item) => item.disabled)).toBe(true)

  cleanup()
  const pickAll = () => screen.getByRole('button', { name: deSales.orders.detail.pickAll })
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Page value={value} busy /><SalesOrderPickAllButton order={value} /></MemoryRouter></QueryClientProvider>)
  expect(pickAll()).toBeDisabled()
  cleanup()
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Page value={value} /><SalesOrderPickAllButton order={value} /></MemoryRouter></QueryClientProvider>)
  expect(pickAll()).toBeEnabled()
})

it('cancelling stands last at the status, in red', () => {
  show(order())
  openMenu('Status')
  expect(entries()).toEqual([deSales.orders.detail.advance.start, deSales.orders.detail.cancel.action])
  expect(screen.getByRole('menuitem', { name: deSales.orders.detail.cancel.action })).toHaveClass('text-destructive')
})
