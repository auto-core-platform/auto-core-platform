import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { downloadSalesOrderDocument } from '@/api/sales-order-documents'
import type { SalesOrder } from '@/api/types'
import { buildPaletteContextSection } from '@/components/global-search/build-palette-context-section'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'
import { triggerBlobDownload } from '@/lib/download'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { SalesOrderPrintMenu } from './SalesOrderPrintMenu'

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
    items: [{ id: 'line-1', is_labor: false }],
    ...overrides,
  }) as unknown as SalesOrder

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
    render(<SalesOrderPrintMenu order={order()} />)

    openMenu()
    choose(label)

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalled())
    expect(downloadSalesOrderDocument).toHaveBeenCalledWith('so-1', kind)
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), `${kind}-SO-2026-0149.pdf`)
  })

  it('WHEN the server refuses THEN a message is shown and nothing is saved', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(downloadSalesOrderDocument).mockRejectedValue(new Error('network'))
    render(<SalesOrderPrintMenu order={order()} />)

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
    render(<SalesOrderPrintMenu order={order(overrides)} />)

    openMenu()

    expect(entries()).toEqual(expected)
  })

  it.each([
    ['cancelled', 'SALES', { status: 'CANCELLED' }],
    ['without lines', 'SALES', { items: [] }],
    ['still a quote', 'SALES', { status: 'QUOTE' }],
    ['a rejected quote', 'SALES', { status: 'QUOTE_REJECTED' }],
    ['opened by a mechanic', 'TECH', {}],
  ] as const)('WHEN the order is %s THEN there is no print button', (_name, role, overrides) => {
    mocks.access = accessForRole(role)

    render(<SalesOrderPrintMenu order={order(overrides)} />)

    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('WHEN the language is English THEN button and entries are English', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('sales')
    render(<SalesOrderPrintMenu order={order()} />)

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
