import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LineJobTarget } from '@/pages/purchase-orders/JobReservationLink'
import type { CounterDemandLine, CounterOrderStatus, CounterPickup } from '@/api/counter-parts'
import { CounterDemandSection, CounterPickupSection } from './CounterDemandSections'
import { CounterOrderDialog } from './CounterOrderDialog'
import { PickupLabels } from './PickupLabels'
import { SalesOrderCounterParts } from './SalesOrderCounterParts'
import { useCounterOrdering } from './use-counter-ordering'

const state = vi.hoisted(() => ({
  role: 'ADMIN' as 'ADMIN' | 'TECH',
  status: undefined as unknown,
  statusError: false,
  demand: [] as unknown[],
  pickups: [] as unknown[],
  sendEmail: vi.fn(),
  decide: vi.fn(),
  createOrder: vi.fn(),
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/api/counter-parts', () => ({
  useCounterStatus: () => ({ data: state.status, isError: state.statusError }),
  useCounterDemand: () => ({ data: state.demand, isError: false }),
  useCounterPickups: () => ({ data: state.pickups, isError: false }),
  useSendPickupEmail: () => ({ mutate: state.sendEmail, isPending: false, isSuccess: false }),
  useDecideCancellation: () => ({ mutate: state.decide, isPending: false }),
  useCreateCounterOrder: () => ({ mutate: state.createOrder, isPending: false }),
}))
vi.mock('@/api/vendors', () => ({
  useVendors: () => ({
    data: { data: [{ id: 'vendor-1', name: 'Teile Müller', supportedBrands: [] }], meta: { total: 1 } },
    isError: false,
    isPlaceholderData: false,
  }),
}))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.assign(state, { role: 'ADMIN', status: undefined, statusError: false, demand: [], pickups: [] })
})

const demandLine: CounterDemandLine = {
  salesOrderItemId: 'line-1',
  salesOrderId: 'so-1',
  orderNumber: 'SO-2026-0001',
  customerName: 'Erika Musterfrau',
  catalogItemId: 'item-1',
  sku: 'WB-1',
  name: 'Wischerblatt',
  unit: 'pcs',
  brandId: null,
  shortageQuantity: '2',
  suggestedUnitCost: '8.5',
}

const readyStatus: CounterOrderStatus = {
  lines: [
    {
      salesOrderItemId: 'line-1',
      description: 'Wischerblatt',
      state: 'READY',
      quantity: '2',
      readyQuantity: '2',
      missingQuantity: '0',
      onOrderQuantity: '0',
      preparedOrderId: null,
      storagePlace: 'KOM · Kommissionierung',
    },
  ],
  cancellations: [],
  everythingThere: true,
  canEmail: true,
  phone: '+43 660 0000000',
  emailSentAt: null,
  emailFailed: false,
}

const show = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)
function Card() {
  return <SalesOrderCounterParts orderId="so-1" ordering={useCounterOrdering('so-1')} orderIsMainAction={false} />
}
const card = () => show(<Card />)

describe('SalesOrderCounterParts (AUT-4512)', () => {
  it('WHEN everything is there THEN storage place and notice show, and the e-mail goes out only on click', () => {
    state.status = readyStatus
    card()
    expect(screen.getByText('Abholbereit')).toBeTruthy()
    expect(screen.getByText('Lagerplatz: KOM · Kommissionierung')).toBeTruthy()
    expect(screen.getByText('Alles da')).toBeTruthy()
    expect(state.sendEmail).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Kunde per E-Mail informieren' }))
    expect(state.sendEmail).toHaveBeenCalledWith('so-1', expect.anything())
  })

  it('WHEN the e-mail was sent THEN its date shows and there is no second send button', () => {
    state.status = { ...readyStatus, emailSentAt: new Date().toISOString() }
    card()
    expect(screen.getByText(/E-Mail gesendet am/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Kunde per E-Mail informieren' })).toBeNull()
  })

  it('WHEN there is no usable address THEN the phone number is offered instead', () => {
    state.status = { ...readyStatus, canEmail: false }
    card()
    expect(screen.getByRole('link', { name: 'Keine E-Mail: +43 660 0000000 anrufen' }).getAttribute('href')).toBe(
      'tel:+43 660 0000000',
    )
  })

  it('WHEN the e-mail failed THEN it says so and offers the phone number instead of a second send', () => {
    state.status = { ...readyStatus, emailFailed: true }
    card()
    expect(screen.getByRole('alert').textContent).toBe('E-Mail konnte nicht gesendet werden')
    expect(screen.getByRole('link', { name: '+43 660 0000000 anrufen' }).getAttribute('href')).toBe('tel:+43 660 0000000')
    expect(screen.queryByText(/E-Mail gesendet am/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Kunde per E-Mail informieren' })).toBeNull()
  })

  it('WHEN part of the delivery is here THEN the card says what is missing', () => {
    state.status = {
      ...readyStatus,
      everythingThere: false,
      lines: [{ ...readyStatus.lines[0], state: 'ORDERED', readyQuantity: '1.5', missingQuantity: '0.5' }],
    }
    card()
    expect(screen.getByText('Bestellt')).toBeTruthy()
    expect(screen.getByText('Da: 1,5')).toBeTruthy()
    expect(screen.getByText('Noch nicht bereit: 0,5')).toBeTruthy()
    expect(screen.queryByText('Alles da')).toBeNull()
  })

  it('WHEN an arrived part belongs to a cancelled line THEN keeping or returning stays possible', () => {
    state.status = {
      ...readyStatus,
      lines: [],
      everythingThere: false,
      cancellations: [
        {
          purchaseOrderItemId: 'poi-1',
          purchaseOrderId: 'po-1',
          purchaseOrderNumber: 'PO-2026-0001',
          partName: 'WB-1 · Wischerblatt',
          quantity: '2',
          receivedQuantity: '2',
        },
      ],
    }
    card()
    expect(screen.getByRole('button', { name: 'Bestellung stornieren' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('Teil ist schon da')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Im Lager behalten' }))
    expect(state.decide).toHaveBeenCalledWith({ id: 'poi-1', decision: 'KEEP_STOCK' }, expect.anything())
    expect(screen.getByRole('button', { name: 'Zurücksenden' })).toBeTruthy()
  })

  it('WHEN two parts were cancelled THEN Cmd+K names each and runs the decision on that part', () => {
    const cancellation = (id: string, partName: string) => ({
      purchaseOrderItemId: id,
      purchaseOrderId: 'po-1',
      purchaseOrderNumber: 'PO-2026-0001',
      partName,
      quantity: '1',
      receivedQuantity: '0',
    })
    state.status = {
      ...readyStatus,
      lines: [],
      everythingThere: false,
      cancellations: [cancellation('poi-1', 'WB-1 · Wischerblatt'), cancellation('poi-2', 'FI-1 · Filter')],
    }
    const palette = renderHook(() => useMountedPageActions())
    card()
    const keep = palette.result.current.filter((action) => action.label.startsWith('Im Lager behalten'))
    expect(keep.map((action) => action.label)).toEqual([
      'Im Lager behalten: WB-1 · Wischerblatt',
      'Im Lager behalten: FI-1 · Filter',
    ])
    expect(new Set(keep.map((action) => action.id)).size).toBe(2)
    act(() => keep[0].onSelect?.())
    expect(state.decide).toHaveBeenCalledWith({ id: 'poi-1', decision: 'KEEP_STOCK' }, expect.anything())
  })

  it('WHEN nothing was ordered and nothing is short THEN there is no card', () => {
    state.status = { ...readyStatus, lines: [], everythingThere: false }
    expect(card().container.textContent).toBe('')
  })

  it('WHEN the status cannot be loaded THEN an error shows', () => {
    state.statusError = true
    card()
    expect(screen.getByRole('alert').textContent).toBe('Kundenteile konnten nicht geladen werden')
  })
})

describe('counter demand and pickups (AUT-4512)', () => {
  it('WHEN lines of two customers are chosen THEN one order is created from them without typing the part', () => {
    state.demand = [
      demandLine,
      { ...demandLine, salesOrderItemId: 'line-2', salesOrderId: 'so-2', customerName: 'Max Muster', name: 'Filter' },
    ]
    show(<CounterDemandSection />)
    expect(screen.getByText('Zuerst Positionen wählen')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wischerblatt auswählen' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Filter auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl bestellen' }))
    const dialog = within(screen.getByRole('dialog'))
    // The customer may look at the screen: cost prices only on request (AUT-4741).
    expect(dialog.queryByRole('textbox', { name: 'EK netto je Einheit: Filter' })).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: 'Einkaufspreise anzeigen' }))
    expect((dialog.getByRole('textbox', { name: 'EK netto je Einheit: Filter' }) as HTMLInputElement).value).toBe('8,5')
    expect(dialog.getAllByText(/2 Stk\./)).toHaveLength(2)
    // Only one vendor carries the parts, so it is preselected and nothing is missing.
    expect(dialog.getByRole('combobox', { name: 'Lieferant' }).textContent).toContain('Teile Müller')
    fireEvent.click(dialog.getByRole('button', { name: 'Bestellung anlegen' }))
    expect(state.createOrder).toHaveBeenCalledWith(
      {
        vendorId: 'vendor-1',
        lines: [
          { salesOrderItemId: 'line-1', unitCost: 8.5 },
          { salesOrderItemId: 'line-2', unitCost: 8.5 },
        ],
      },
      expect.anything(),
    )
  })

  it('WHEN a search hides a chosen line THEN only the visible one goes into the order, and the hidden tick stays (AUT-4406)', () => {
    state.demand = [demandLine, { ...demandLine, salesOrderItemId: 'line-2', orderNumber: 'SO-2026-0002', customerName: 'Max Muster', sku: 'FI-1', name: 'Filter' }]
    const section = (search: string) => (
      <MemoryRouter>
        <CounterDemandSection search={search} />
      </MemoryRouter>
    )
    const { rerender } = render(section(''))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wischerblatt auswählen' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Filter auswählen' }))

    rerender(section('muster fi1'))
    expect(screen.queryByRole('checkbox', { name: 'Wischerblatt auswählen' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl bestellen' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: 'Bestellung anlegen' }))
    expect(state.createOrder).toHaveBeenCalledWith(
      { vendorId: 'vendor-1', lines: [{ salesOrderItemId: 'line-2', unitCost: 8.5 }] },
      expect.anything(),
    )
    fireEvent.click(dialog.getByRole('button', { name: 'Abbrechen' }))

    rerender(section(''))
    expect(screen.getByRole('checkbox', { name: 'Wischerblatt auswählen' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('checkbox', { name: 'Filter auswählen' }).getAttribute('aria-checked')).toBe('false')
  })

  it.each(['SO-2026-0001', 'erika', 'wb1', 'wischer'])('WHEN the search is "%s" THEN only the customer line it fits shows', (search) => {
    state.demand = [{ ...demandLine, salesOrderItemId: 'line-2', orderNumber: 'SO-2026-0002', customerName: 'Max Muster', sku: 'FI-1', name: 'Filter' }, demandLine]
    show(<CounterDemandSection search={search} />)
    expect(screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['Wischerblatt auswählen'])
  })

  it('WHEN no customer line matches the search THEN the section is absent (AUT-4406)', () => {
    state.demand = [demandLine]
    expect(show(<CounterDemandSection search="Ölfilter" />).container.textContent).toBe('')
  })

  it('WHEN a line arrives while the dialog is open THEN its hidden cost price is ordered with it (AUT-4741)', () => {
    const late = { ...demandLine, salesOrderItemId: 'line-2', name: 'Filter', suggestedUnitCost: '3.2' } as CounterDemandLine
    const dialog = (lines: CounterDemandLine[]) => (
      <MemoryRouter>
        <CounterOrderDialog lines={lines} open onOpenChange={vi.fn()} />
      </MemoryRouter>
    )
    const { rerender } = render(dialog([demandLine]))
    rerender(dialog([demandLine, late]))
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }))
    expect(state.createOrder.mock.lastCall?.[0]).toMatchObject({
      lines: [{ unitCost: 8.5 }, { salesOrderItemId: 'line-2', unitCost: 3.2 }],
    })
  })

  it('WHEN a part is of another brand THEN the warning is confirmed before the order is created (AUT-4351)', () => {
    state.demand = [demandLine]
    state.createOrder.mockImplementation((input: { confirmOtherBrands?: boolean }, options: { onError: (error: Error) => void }) => {
      if (!input.confirmOtherBrands) options.onError(Object.assign(new Error('refused'), {
        status: 400,
        data: { code: 'VENDOR_BRAND_NOT_SUPPORTED', vendorName: 'Teile Müller', brandName: 'Bosch', itemNo: 'WB-1' },
      }))
    })
    show(<CounterDemandSection />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wischerblatt auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl bestellen' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bestellung anlegen' }))
    const warning = screen.getByRole('alertdialog')
    expect(warning.textContent).toMatch(/Teile Müller.*Bosch.*WB-1/)
    fireEvent.click(within(warning).getByRole('button', { name: 'Trotzdem bestellen' }))
    expect(state.createOrder).toHaveBeenLastCalledWith(expect.objectContaining({ vendorId: 'vendor-1', confirmOtherBrands: true }), expect.anything())
  })

  it('WHEN the page has not loaded the unit and vendor texts THEN the section loads them itself', async () => {
    // As on the real routes: purchasing and sales do not preload these.
    i18n.removeResourceBundle('de', 'inventory')
    i18n.removeResourceBundle('de', 'finance')
    state.demand = [demandLine]
    show(<CounterDemandSection />)
    expect((await screen.findByText(/2 Stk\./)).textContent).toBe('2 Stk. · Erika Musterfrau · SO-2026-0001')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wischerblatt auswählen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl bestellen' }))
    const vendor = await within(screen.getByRole('dialog')).findByRole('combobox', { name: 'Lieferant' })
    expect(vendor.textContent).toBe('Teile Müller')
  })

  it('WHEN no customer line is short THEN the section is absent', () => {
    expect(show(<CounterDemandSection />).container.textContent).toBe('')
  })

  it('WHEN a part was not collected in time THEN it is marked', () => {
    const pickup: CounterPickup = {
      salesOrderId: 'so-1',
      orderNumber: 'SO-2026-0001',
      customerName: 'Erika Musterfrau',
      phone: null,
      storagePlace: 'KOM · Kommissionierung',
      daysWaiting: 15,
      overdue: true,
      emailSentAt: null,
      emailFailed: false,
    }
    state.pickups = [pickup]
    show(<CounterPickupSection />)
    const row = screen.getByRole('listitem')
    expect(row.textContent).toContain('Nicht abgeholt')
    expect(row.textContent).toContain('Seit 15 Tagen · KOM · Kommissionierung')
  })
})

describe('PickupLabels (AUT-4512)', () => {
  const item = (id: string, received: string, lineCancelled = false) => ({
    id,
    quantity_received: received,
    catalog_item: { sku: 'WB-1', name: 'Wischerblatt' },
    sales_link: {
      salesOrderId: 'so-1',
      salesOrderNumber: 'SO-2026-0001',
      customerName: 'Erika Musterfrau',
      lineCancelled,
      decision: null,
    },
  })
  const labels = (items: unknown[]) => show(<PickupLabels order={{ items } as never} />)

  it('WHEN goods for a customer arrived THEN a label and the notice to inform them show', () => {
    state.status = readyStatus
    labels([item('a', '2')])
    const region = within(screen.getByTestId('pickup-labels'))
    expect(region.getByText('Erika Musterfrau')).toBeTruthy()
    expect(region.getByText('SO-2026-0001')).toBeTruthy()
    expect(region.getByRole('link', { name: 'SO-2026-0001: Alles da – Kunde informieren' })).toBeTruthy()
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    fireEvent.click(region.getByRole('button', { name: 'Etiketten drucken' }))
    expect(print).toHaveBeenCalledOnce()
  })

  it('WHEN nothing has arrived or the line was cancelled THEN there is no label', () => {
    expect(labels([item('a', '0'), item('b', '1', true)]).container.textContent).toBe('')
  })
})

describe('supplier order line (AUT-4512)', () => {
  it('WHEN the line was ordered for a customer THEN it names sales order and customer', () => {
    const sales_link = {
      salesOrderId: 'so-1',
      salesOrderNumber: 'SO-2026-0001',
      customerName: 'Erika Musterfrau',
      lineCancelled: true,
      decision: null,
    }
    show(<LineJobTarget item={{ sales_link } as never} />)
    expect(screen.getByRole('link', { name: 'für SO-2026-0001 · Erika Musterfrau' }).getAttribute('href')).toBe(
      '/sales-orders/so-1',
    )
    expect(screen.getByTestId('sales-link').textContent).toContain('Position storniert')
  })
})
