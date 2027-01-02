import { loanerDamageRepairedActionId } from '@/features/actions/loaner-damage-actions'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { WHO_HAD_ANSWER_ATTRIBUTE } from '@/features/actions/loaner-history-actions'
import type { FixtureRole } from '@/access/role-permissions'
import type { LoanerBooking, LoanerDamage, LoanerVehicle } from '@/api/loaner-vehicles'
import type { CustomerErasureStatus } from '@/api/customer-gdpr'
import type { TyreSet } from '@/api/tyre-storage'
import type { Invoice, Vendor, WarrantyClaim, WorkshopOrder } from '@/api/types'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { downloadCreditNotePdf, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { canPrintCreditNote, canRecordTyreMeasurement } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS, isRegisteredEntityActionId } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createCreditNotePrintAction,
  creditNoteToActionRecord,
  type CreditNoteActionRecord,
  type CreditNoteRowActionContext,
} from '@/features/actions/credit-note-row-actions'
import { canSwapTyreSets, createTyreSetTyreMeasurementAction, createTyreSwapAction, type TyreSetRowActionContext, type TyreSwapActionContext, type TyreSwapActionRecord } from '@/features/actions/tyre-set-row-actions'
import { createWorkshopOrderTyreMeasurementAction, type WorkshopOrderListRow, type WorkshopOrderRowActionContext } from '@/features/actions/work-order-row-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import {
  clearUndoEligibleEntry,
  setUndoEligibleEntry,
} from '@/features/interaction/undo-eligible-entry-store'
import { triggerBlobDownload } from '@/lib/download'
import { i18n } from '@/lib/i18n'
import { toast } from 'sonner'
import type { PaletteContextAction } from './global-search-context-actions'
import { buildPaletteContextSection } from './build-palette-context-section'

vi.mock('@/features/actions/action-confirm-host', () => ({ requestEntityActionConfirm: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/api/useCreditNotes', async () => {
  const actual = await vi.importActual<typeof import('@/api/useCreditNotes')>('@/api/useCreditNotes')
  return { ...actual, downloadCreditNotePdf: vi.fn() }
})

const tyreSet: TyreSet = {
  id: 'set-1',
  number: 'TS-000042',
  customerId: 'customer-1',
  vehicleId: 'vehicle-1',
  siteId: 'site-1',
  label: 'Winter set',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  status: 'IN_STORAGE',
}

const translations = {
  nav: i18n.getFixedT('de', 'nav') as TFunction<'nav'>,
  workshop: i18n.getFixedT('de', 'workshop') as TFunction<'workshop'>,
  customers: i18n.getFixedT('de', 'customers') as TFunction<'customers'>,
  vehicles: i18n.getFixedT('de', 'vehicles') as TFunction<'vehicles'>,
  finance: i18n.getFixedT('de', 'finance') as TFunction<'finance'>,
  sales: i18n.getFixedT('de', 'sales') as TFunction<'sales'>,
  hr: i18n.getFixedT('de', 'hr') as TFunction<'hr'>,
  vehicleStock: i18n.getFixedT('de', 'vehicleStock') as TFunction<'vehicleStock'>,
  inventory: i18n.getFixedT('de', 'inventory') as TFunction<'inventory'>,
}

type TestRole = FixtureRole | null | undefined

function buildSection(role: TestRole, record: TyreSet = tyreSet, query = '') {
  const navigate = vi.fn()
  const section = buildPaletteContextSection(
    { entity: 'tyre_set', id: record.id },
    accessForRole(role),
    query,
    { tyreSet: record },
    translations,
    {
      workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
      customer: { navigate, onDelete: vi.fn(), t: translations.customers },
      vehicle: { navigate, t: translations.vehicles },
      estimate: { navigate },
      tyreSet: { navigate },
      creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
      salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
    },
  )
  return { section, navigate }
}

afterEach(cleanup)

describe('vendor palette context (AUT-1836)', () => {
  function vendorSection(linkedRecordsCount: number, mounted: PaletteContextAction[] = [], blocked: string[] = []) {
    const navigate = vi.fn()
    const vendor = { id: 'vendor-1', name: 'Hella', linked_records_count: linkedRecordsCount } as never
    return buildPaletteContextSection(
      { entity: 'vendor', id: 'vendor-1' },
      accessForRole('OWNER'),
      '',
      { vendor },
      translations,
      { vendor: { navigate, onDelete: vi.fn() } } as never,
      mounted,
      blocked,
    )
  }

  it('greys out a step of its own that the open page has blocked', () => {
    const items = vendorSection(0, [], [ENTITY_ACTION_IDS.vendorDelete])?.items ?? []
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.vendorDelete])
    expect(items.length).toBeGreaterThan(1)
  })

  it('lists a step once that the open page offers too, and adds what only the page has', () => {
    const own = vendorSection(0)!.items
    const ids = (items: PaletteContextAction[] = []) => items.map((item) => item.id)
    const pageOnly = { ...own[0]!, id: 'vendor.onlyOnPage' }
    expect(ids(vendorSection(0, [...own, pageOnly])?.items)).toEqual([...ids(own), 'vendor.onlyOnPage'])
  })

  it.each([
    [0, true],
    [2, false],
  ])('with %i linked records, delete offered: %s', (count, offered) => {
    const ids = vendorSection(count)?.items.map((item) => item.id) ?? []
    expect(ids.includes(ENTITY_ACTION_IDS.vendorDelete)).toBe(offered)
  })
})

describe('tyre set palette context', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'TECH'] as const)('offers the same registered page and palette action to %s', (role) => {
    const { section, navigate } = buildSection(role)
    expect(section?.items.map((item) => item.id)).toEqual(['tyreSet.recordTyreMeasurement'])
    const action = section!.items[0]
    expect(isRegisteredEntityActionId(action.id)).toBe(true)
    expect(action.label).toBe('Reifenmessung erfassen')
    const definition = createTyreSetTyreMeasurementAction(translations.workshop)
    expect(definition.isAllowed).toBe(canRecordTyreMeasurement)
    render(createElement(RegistryActionButton<TyreSet, TyreSetRowActionContext>, {
      action: definition, record: tyreSet, runContext: { navigate }, access: accessForRole(role),
    }))
    const button = screen.getByRole('button', { name: 'Reifenmessung erfassen' })
    expect(button).toHaveAttribute('data-action-id', 'tyreSet.recordTyreMeasurement')
    fireEvent.click(button)
    action.onSelect()
    expect(navigate.mock.calls).toEqual([
      ['/workshop/tyre-storage/set-1?action=recordTyreMeasurement'],
      ['/workshop/tyre-storage/set-1?action=recordTyreMeasurement'],
    ])
  })

  it.each(['ACCOUNTING', 'DEMO', null, undefined] as const)(
    'hides measurement from role %s without the permission',
    (role) => expect(buildSection(role).section).toBeNull(),
  )

  it.each(['NEW', 'IN_STORAGE', 'ON_VEHICLE', 'RETURNED'] as const)(
    'allows measurement for vehicle-linked %s sets',
    (status) => expect(buildSection('ADMIN', { ...tyreSet, status }).section?.items).toHaveLength(1),
  )

  it('allows condition inspection of disposed sets without a storage movement', () => {
    expect(buildSection('ADMIN', { ...tyreSet, status: 'DISPOSED' }).section?.items).toHaveLength(1)
  })

  it.each([undefined, null, ''])('hides measurement without a vehicle (%s)', (vehicleId) => {
    expect(buildSection('ADMIN', { ...tyreSet, vehicleId }).section).toBeNull()
  })

  it('filters the measurement action by label and hides unrelated queries', () => {
    expect(buildSection('ADMIN', tyreSet, 'Reifenmessung').section?.items).toHaveLength(1)
    expect(buildSection('ADMIN', tyreSet, tyreSet.label).section?.items).toHaveLength(1)
    expect(buildSection('ADMIN', tyreSet, 'unrelated query').section).toBeNull()
  })
})

describe('work order measurement page and palette parity', () => {
  const order: WorkshopOrder = {
    id: 'order-1',
    order_number: 'WO-1',
    status: 'INVOICED',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 50000,
    fuel_level: 50,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [],
    createdAt: '2026-01-01T12:00:00Z',
  }

  it.each(['OWNER', 'ADMIN', 'SALES', 'TECH', 'ACCOUNTING', 'DEMO', null, undefined] as const)(
    'uses identical role gating and deep links for an invoiced order (%s)',
    (role) => {
      const navigate = vi.fn()
      const workshop = { navigate, generatePdf: {} as never, t: translations.workshop }
      const section = buildPaletteContextSection(
        { entity: 'workshop_order', id: order.id }, accessForRole(role), '', { order }, translations,
        {
          workshop,
          customer: { navigate, onDelete: vi.fn(), t: translations.customers },
          vehicle: { navigate, t: translations.vehicles },
          estimate: { navigate },
          tyreSet: { navigate },
          creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        },
      )
      const action = section?.items.find((item) => item.id === 'workOrder.recordTyreMeasurement')
      const definition = createWorkshopOrderTyreMeasurementAction(translations.workshop)
      expect(definition.isAllowed).toBe(canRecordTyreMeasurement)
      render(createElement(RegistryActionButton<WorkshopOrderListRow, WorkshopOrderRowActionContext>, {
        action: definition, record: workshopOrderToListRow(order), runContext: workshop, access: accessForRole(role),
      }))
      const button = screen.queryByRole('button', { name: 'Reifenmessung erfassen' })
      if (role === 'OWNER' || role === 'ADMIN' || role === 'SALES' || role === 'TECH') {
        expect(button).toHaveAttribute('data-action-id', 'workOrder.recordTyreMeasurement')
        expect(action?.label).toBe('Reifenmessung erfassen')
        fireEvent.click(button!)
        action!.onSelect()
        expect(navigate.mock.calls).toEqual([
          ['/workshop/orders/order-1?action=recordTyreMeasurement'],
          ['/workshop/orders/order-1?action=recordTyreMeasurement'],
        ])
      } else {
        expect(button).toBeNull()
        expect(action).toBeUndefined()
      }
    },
  )
})

describe('work order Räderwechsel page and palette parity (AUT-2097)', () => {
  const order: WorkshopOrder = {
    id: 'order-1',
    order_number: 'WO-1',
    status: 'INTAKE',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 50000,
    fuel_level: 50,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [],
    createdAt: '2026-01-01T12:00:00Z',
  }

  function paletteItem(role: TestRole, record: WorkshopOrder, navigate = vi.fn(), itemId: string = ENTITY_ACTION_IDS.tyreSetSwap) {
    const workshop = { navigate, generatePdf: {} as never, t: translations.workshop }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: record.id }, accessForRole(role), '', { order: record }, translations,
      {
        workshop,
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return section?.items.find((item) => item.id === itemId)
  }

  it.each(['OWNER', 'ADMIN', 'SALES', 'TECH', 'ACCOUNTING', 'DEMO', null, undefined] as const)(
    'uses the same role gate and opens the order with ?action=tyreSet.swap (%s)',
    (role) => {
      const navigate = vi.fn()
      const item = paletteItem(role, order, navigate)
      const definition = createTyreSwapAction(translations.inventory)
      render(createElement(RegistryActionButton<TyreSwapActionRecord, TyreSwapActionContext>, {
        action: definition, record: { orderId: order.id, hasStoredSet: true }, runContext: { navigate: vi.fn() }, access: accessForRole(role),
      }))
      const button = screen.queryByRole('button', { name: 'Räderwechsel' })
      if (canSwapTyreSets(accessForRole(role))) {
        expect(button).toHaveAttribute('data-action-id', 'tyreSet.swap')
        expect(item?.label).toBe('Räderwechsel')
        item!.onSelect()
        expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=tyreSet.swap')
      } else {
        expect(button).toBeNull()
        expect(item).toBeUndefined()
      }
    },
  )

  const booked = { ...order, status: 'SCHEDULED' as const, scheduled_start_at: '2026-12-14T09:00:00Z' }

  it.each([
    [ENTITY_ACTION_IDS.tyreSetOutboundAssign, 'Auszulagernder Satz'],
    [ENTITY_ACTION_IDS.tyreSetOutboundRemove, 'Zuordnung entfernen'],
  ])('offers %s for booked orders under the check-out gate and opens the order with ?action', (id, label) => {
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      const navigate = vi.fn()
      const item = paletteItem(role, booked, navigate, id)
      expect(item?.label).toBe(label)
      item!.onSelect()
      expect(navigate).toHaveBeenCalledWith(`/workshop/orders/order-1?action=${id}`)
    }
    for (const role of ['TECH', 'ACCOUNTING', 'DEMO', null, undefined] as const) {
      expect(paletteItem(role, booked, vi.fn(), id)).toBeUndefined()
    }
  })

  it.each([ENTITY_ACTION_IDS.tyreSetOutboundAssign, ENTITY_ACTION_IDS.tyreSetOutboundRemove])(
    'does not offer %s for an order without an appointment or already in progress',
    (id) => {
      expect(paletteItem('ADMIN', { ...booked, scheduled_start_at: null }, vi.fn(), id)?.disabled ?? true).toBeTruthy()
      expect(paletteItem('ADMIN', { ...booked, status: 'IN_PROGRESS' }, vi.fn(), id)?.disabled ?? true).toBeTruthy()
    },
  )

  it('offers Räder einlagern on open orders under the create gate and opens the order with ?action (AUT-4183)', () => {
    const id = ENTITY_ACTION_IDS.tyreSetStoreForOrder
    const navigate = vi.fn()
    paletteItem('SALES', order, navigate, id)!.onSelect()
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/order-1?action=${id}`)
    for (const role of ['TECH', 'ACCOUNTING', 'DEMO', null] as const) expect(paletteItem(role, order, vi.fn(), id)).toBeUndefined()
    for (const closed of [{ ...order, status: 'COMPLETED' as const }, { ...order, status: 'INVOICED' as const }, { ...order, purpose: 'STOCK_PREP' as const }]) {
      expect(paletteItem('ADMIN', closed, vi.fn(), id)?.disabled ?? true).toBeTruthy()
    }
  })

  it('offers no Räderwechsel on a locked order', () => {
    expect(paletteItem('ADMIN', { ...order, status: 'INVOICED' })).toBeUndefined()
    expect(paletteItem('ADMIN', order)).toBeDefined()
  })
})

describe('work order notes undo palette context', () => {
  const openOrder: WorkshopOrder = {
    id: 'order-undo-1',
    order_number: 'WO-UNDO',
    status: 'INTAKE',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 1000,
    fuel_level: 50,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [],
    createdAt: '2026-01-01T12:00:00Z',
    updatedAt: '2026-11-05T12:00:00.000Z',
  }

  afterEach(() => {
    clearUndoEligibleEntry()
  })

  it('WHEN Cmd/Ctrl+K Undo is invoked on desktop after the pilot edit THEN the existing Undo action still runs', () => {
    setUndoEligibleEntry({
      actionId: ENTITY_ACTION_IDS.workOrderUndoNotes,
      orderId: openOrder.id,
      previousNotes: 'Old notes',
      expectedUpdatedAt: '2026-11-05T12:00:00.000Z',
      contextGeneration: 0,
    })
    const undoNotes = vi.fn()
    const navigate = vi.fn()
    const workshop = {
      navigate,
      generatePdf: {} as never,
      t: translations.workshop,
      undoNotes,
    }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: openOrder.id },
      accessForRole('ADMIN'),
      '',
      { order: openOrder },
      translations,
      {
        workshop,
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    const item = section?.items.find((entry) => entry.id === ENTITY_ACTION_IDS.workOrderUndoNotes)
    expect(item?.label).toBe(translations.workshop('orderDetail.undoNotes.action'))
    item!.onSelect()
    expect(undoNotes).toHaveBeenCalledWith(openOrder.id)
  })

  it('omits undo from Cmd+K when the order updatedAt no longer matches the eligible entry', () => {
    setUndoEligibleEntry({
      actionId: ENTITY_ACTION_IDS.workOrderUndoNotes,
      orderId: openOrder.id,
      previousNotes: 'Old notes',
      expectedUpdatedAt: '2026-11-05T12:00:00.000Z',
      contextGeneration: 0,
    })
    const navigate = vi.fn()
    const workshop = {
      navigate,
      generatePdf: {} as never,
      t: translations.workshop,
      undoNotes: vi.fn(),
    }
    const staleOrder = { ...openOrder, updatedAt: '2026-11-05T13:00:00.000Z' }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: staleOrder.id },
      accessForRole('ADMIN'),
      '',
      { order: staleOrder },
      translations,
      {
        workshop,
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    expect(
      section?.items.find((entry) => entry.id === ENTITY_ACTION_IDS.workOrderUndoNotes),
    ).toBeUndefined()
  })
})

describe('work order reschedule and task status in Cmd+K', () => {
  const order: WorkshopOrder = {
    id: 'order-1',
    order_number: 'WO-1',
    status: 'SCHEDULED',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 1000,
    fuel_level: 50,
    bayId: 'bay-1',
    scheduledStartAt: '2026-08-21T06:00:00.000Z',
    scheduledEndAt: '2026-08-21T07:30:00.000Z',
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [
      {
        id: 'task-1',
        title: 'Oil Change',
        lineItemsVersion: 0,
        status: 'IN_PROGRESS',
        done: false,
        lineItems: [],
      },
    ],
    createdAt: '2026-01-01T12:00:00Z',
    updatedAt: '2026-08-21T06:00:00.000Z',
  }

  function sectionFor(role: FixtureRole) {
    const updateTaskStatus = vi.fn()
    const reschedule = vi.fn()
    const navigate = vi.fn()
    const workshop = {
      navigate,
      generatePdf: {} as never,
      t: translations.workshop,
      updateTaskStatus,
      reschedule,
    }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: order.id },
      accessForRole(role),
      '',
      { order },
      translations,
      {
        workshop,
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { section, updateTaskStatus, reschedule }
  }

  it('runs a task status and a reschedule from the palette with the registry actions', () => {
    const { section, updateTaskStatus, reschedule } = sectionFor('ADMIN')
    const taskStatus = section?.items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderTaskState)
    const waiting = taskStatus?.children
      ?.find((task) => task.label === 'Oil Change')
      ?.children?.find((choice) => choice.id.endsWith('WAITING_PARTS'))
    expect(taskStatus?.children?.[0]?.children?.some((choice) => choice.id.endsWith('IN_PROGRESS'))).toBe(
      false,
    )
    waiting?.onSelect()
    expect(updateTaskStatus).toHaveBeenCalledWith('order-1', 'task-1', 'WAITING_PARTS', 'IN_PROGRESS')

    const move = section?.items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReschedule)
    const dates = move?.children?.filter((choice) => /\d{8}$/.test(choice.id)) ?? []
    expect(dates.length).toBeGreaterThan(0)
    expect(dates.some((choice) => choice.id.endsWith('20260821'))).toBe(false)
    dates[0]?.onSelect()
    expect(reschedule).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-1',
        bayId: 'bay-1',
        startIso: '2026-08-21T06:00:00.000Z',
        endIso: '2026-08-21T07:30:00.000Z',
      }),
    )
  })

  it('keeps reschedule for a technician and withholds task status', () => {
    const { section } = sectionFor('TECH')
    expect(section?.items.map((item) => item.id)).toContain(ENTITY_ACTION_IDS.workOrderReschedule)
    expect(section?.items.map((item) => item.id)).not.toContain(ENTITY_ACTION_IDS.workOrderTaskState)
  })

  it('offers only extend and time editing for a running order', () => {
    const { section } = sectionFor('ADMIN')
    const inProgress = buildPaletteContextSection(
      { entity: 'workshop_order', id: order.id },
      accessForRole('ADMIN'),
      '',
      { order: { ...order, status: 'IN_PROGRESS' } },
      translations,
      {
        workshop: {
          navigate: vi.fn(),
          generatePdf: {} as never,
          t: translations.workshop,
          updateTaskStatus: vi.fn(),
          reschedule: vi.fn(),
        },
        customer: { navigate: vi.fn(), onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate: vi.fn(), t: translations.vehicles },
        estimate: { navigate: vi.fn() },
        tyreSet: { navigate: vi.fn() },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate: vi.fn(), onDelete: vi.fn(), t: translations.sales },
      },
    )
    expect(section?.items.map((item) => item.id)).toContain(ENTITY_ACTION_IDS.workOrderReschedule)
    // AUT-2073: a running order cannot move to another day, but its end can be extended and its times edited.
    const running = inProgress?.items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReschedule)
    expect(running?.children?.map((child) => child.id.split('.').pop()).sort()).toEqual([
      'editTimes',
      'plus30',
      'plus60',
      'plusDay',
    ])
  })
})

describe('credit note print page and palette parity', () => {
  function makeCreditNote(overrides: Partial<CreditNoteResponseDto> = {}): CreditNoteResponseDto {
    return {
      id: 'cn-1',
      originalInvoiceId: 'inv-1',
      status: 'FINALIZED',
      creditNumber: 'CN-2026-0001',
      date: '2026-03-01',
      reason: 'Pricing correction',
      version: 1,
      totalNet: '50.00',
      totalTax: '9.50',
      totalGross: '59.50',
      items: [],
      remainingLines: [],
      pdfGeneratedAt: '2026-03-02T00:00:00.000Z',
      ...overrides,
    }
  }

  function buildCreditNoteSection(role: TestRole, note: CreditNoteResponseDto) {
    const navigate = vi.fn()
    const generateAndDownload = vi.fn().mockResolvedValue(true)
    const section = buildPaletteContextSection(
      { entity: 'credit_note', id: note.id },
      accessForRole(role),
      '',
      { creditNote: note },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { section, generateAndDownload }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['OWNER', '2026-03-02T00:00:00.000Z', true],
    ['OWNER', null, true],
    ['ADMIN', null, true],
    ['SALES', '2026-03-02T00:00:00.000Z', true],
    ['SALES', null, false],
    ['TECH', '2026-03-02T00:00:00.000Z', false],
  ] as const)('offers the same registered print action to %s (pdfGeneratedAt=%s)', (role, pdfGeneratedAt, visible) => {
    const { section } = buildCreditNoteSection(role, makeCreditNote({ pdfGeneratedAt }))
    const definition = createCreditNotePrintAction(translations.finance)
    expect(definition.isAllowed).toBe(canPrintCreditNote)
    if (!visible) {
      expect(section).toBeNull()
      return
    }
    const action = section!.items[0]
    expect(action.id).toBe('creditNote.print')
    expect(isRegisteredEntityActionId(action.id)).toBe(true)
    expect(action.label).toBe('PDF herunterladen')
    render(createElement(RegistryActionButton<CreditNoteActionRecord, CreditNoteRowActionContext>, {
      action: definition,
      record: creditNoteToActionRecord(makeCreditNote({ pdfGeneratedAt }), accessForRole(role)),
      runContext: { t: translations.finance, generateAndDownload: vi.fn() },
      access: accessForRole(role),
    }))
    expect(screen.getByRole('button', { name: 'PDF herunterladen' })).toHaveAttribute(
      'data-action-id',
      'creditNote.print',
    )
  })

  it('generates over POST then downloads for OWNER when no PDF exists yet', async () => {
    const { section, generateAndDownload } = buildCreditNoteSection('OWNER', makeCreditNote({ pdfGeneratedAt: null }))
    section!.items[0].onSelect()
    await waitFor(() =>
      expect(generateAndDownload).toHaveBeenCalledWith(
        expect.objectContaining({
          postUrl: '/api/credit-notes/cn-1/pdf',
          getUrl: '/api/credit-notes/cn-1/pdf',
        }),
      ),
    )
    expect(downloadCreditNotePdf).not.toHaveBeenCalled()
  })

  it('downloads an existing PDF over GET only for SALES and never POSTs', async () => {
    const blob = new Blob(['pdf'], { type: 'application/pdf' })
    vi.mocked(downloadCreditNotePdf).mockResolvedValue(blob)
    const { section, generateAndDownload } = buildCreditNoteSection(
      'SALES',
      makeCreditNote({ pdfGeneratedAt: '2026-03-02T00:00:00.000Z' }),
    )
    section!.items[0].onSelect()
    await waitFor(() => expect(downloadCreditNotePdf).toHaveBeenCalledWith('cn-1', { poll: false }))
    expect(triggerBlobDownload).toHaveBeenCalledWith(blob, 'credit_note_cn_2026_0001.pdf')
    expect(generateAndDownload).not.toHaveBeenCalled()
  })
})

describe('work order page actions in the palette (AUT-703)', () => {
  const completedOrder: WorkshopOrder = {
    id: 'order-1',
    order_number: 'WO-703',
    status: 'COMPLETED',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 1000,
    fuel_level: 50,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [],
    createdAt: '2026-01-01T12:00:00Z',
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
      loanerVehicleStatus: 'AVAILABLE',
    },
  }
  const draftClaim = {
    id: 'claim-1',
    type: 'GARANTIE',
    status: 'DRAFT',
    updatedAt: '2026-11-20T10:00:00.000Z',
  } as unknown as WarrantyClaim

  function sectionFor(role: FixtureRole, cancelLoanerBooking?: (bookingId: string) => void) {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: completedOrder.id },
      accessForRole(role),
      '',
      { order: completedOrder, warrantyClaims: [draftClaim] },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop, cancelLoanerBooking },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { items: section?.items ?? [], navigate }
  }

  // WHEN an advisor opens Cmd+K on the order THEN checkout, warranty and loaner actions open the page that runs them.
  it('opens the checkout, warranty claim and hand-over on the order page with the registry action id', () => {
    const { items, navigate } = sectionFor('SALES')
    const byId = (id: string) => items.find((item) => item.id === id)

    byId(ENTITY_ACTION_IDS.workOrderCreateDraftInvoice)?.onSelect()
    byId(ENTITY_ACTION_IDS.warrantyClaimPrint)?.children?.[0]?.onSelect()
    byId(ENTITY_ACTION_IDS.loanerBookingHandOver)?.children?.[0]?.onSelect()

    expect(navigate.mock.calls).toEqual([
      ['/workshop/orders/order-1?action=workOrder.createDraftInvoice'],
      ['/workshop/orders/order-1/garantie-kulanz?claim=claim-1&action=warrantyClaim.print.claim1'],
      ['/workshop/orders/order-1?action=loanerBooking.handOver.booking1'],
    ])
    expect(byId(ENTITY_ACTION_IDS.workOrderIssueInvoice)).toBeUndefined()
    expect(byId(ENTITY_ACTION_IDS.loanerBookingReturn)).toBeUndefined()
  })

  it.each([
    ['an accepted appointment', true],
    ['a walk-in', false],
  ])('offers taking back the intake from Cmd+K for %s: %s (AUT-3915)', (_case, intakeUndoOffered) => {
    const order: WorkshopOrder = { ...completedOrder, status: 'INTAKE', intakeUndoOffered }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: order.id },
      accessForRole('SALES'),
      '',
      { order },
      translations,
      { workshop: { navigate: vi.fn(), generatePdf: {} as never, t: translations.workshop } } as unknown as Parameters<typeof buildPaletteContextSection>[5],
    )

    expect(section?.items.some((item) => item.id === ENTITY_ACTION_IDS.workOrderIntakeUndo)).toBe(intakeUndoOffered)
  })

  // WHEN an advisor opens Cmd+K on an order without loaner THEN "book loaner" opens the order with its action id (AUT-2015).
  it('offers booking a loaner on an order without one and opens the order page dialog', () => {
    const navigate = vi.fn()
    const order: WorkshopOrder = { ...completedOrder, status: 'IN_PROGRESS', customer_id: 'customer-1', loanerBooking: null }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: order.id },
      accessForRole('SALES'),
      '',
      { order },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    section?.items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderLoanerBook)?.onSelect()
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.loanerBook')
  })

  // WHEN the order is completed THEN Cmd+K does not offer "book loaner" (AUT-2653).
  it('offers no loaner booking on a completed order', () => {
    const navigate = vi.fn()
    const order: WorkshopOrder = { ...completedOrder, status: 'COMPLETED', customer_id: 'customer-1', loanerBooking: null }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: order.id },
      accessForRole('SALES'),
      '',
      { order },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    expect(section?.items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderLoanerBook)).toBeUndefined()
  })

  it('cancels a reserved loaner booking from Cmd+K after a single confirmation when the workshop context provides the mutation', () => {
    vi.mocked(requestEntityActionConfirm).mockClear()
    const cancelLoanerBooking = vi.fn()
    const { items } = sectionFor('SALES', cancelLoanerBooking)
    const cancelChild = items.find((item) => item.id === ENTITY_ACTION_IDS.loanerBookingCancel)?.children?.[0]
    expect(cancelChild).toBeDefined()

    cancelChild!.onSelect()
    expect(cancelLoanerBooking).not.toHaveBeenCalled()
    expect(requestEntityActionConfirm).toHaveBeenCalledTimes(1)
    vi.mocked(requestEntityActionConfirm).mock.calls[0]![0].onConfirm()
    expect(cancelLoanerBooking).toHaveBeenCalledWith('booking-1')
  })

  it('navigates to the loaner page without double-confirming when cancelLoanerBooking is absent', () => {
    vi.mocked(requestEntityActionConfirm).mockClear()
    const { items, navigate } = sectionFor('SALES')
    const cancelChild = items.find((item) => item.id === ENTITY_ACTION_IDS.loanerBookingCancel)?.children?.[0]
    expect(cancelChild).toBeDefined()

    cancelChild!.onSelect()
    expect(requestEntityActionConfirm).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerBooking.cancel.booking1',
    )
  })

  it('withholds the page actions from a technician, who has none of these buttons', () => {
    const ids = sectionFor('TECH').items.map((item) => item.id)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderCheckout)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.warrantyClaimPrint)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.loanerBookingCancel)
  })
})

describe('booking request palette context (AUT-3776)', () => {
  it.each([
    [true, true],
    [false, false],
  ])('with separateAllowed %s the separate appointment is offered: %s', (separateAllowed, offered) => {
    const navigate = vi.fn()
    const bookingRequest = { id: 'req-1', customerName: 'Erika', plate: 'W 123 AB', openOrder: { separateAllowed } }
    const section = buildPaletteContextSection(
      { entity: 'booking_request', id: '' },
      accessForRole('SALES'),
      '',
      { bookingRequests: [bookingRequest as never] },
      translations,
      { workshop: { navigate, generatePdf: {} as never, t: translations.workshop } } as never,
    )
    const ids = section?.items.map((item) => item.id) ?? []
    expect(ids).toContain(ENTITY_ACTION_IDS.bookingRequestAccept)
    expect(ids.includes(ENTITY_ACTION_IDS.bookingRequestAcceptSeparate)).toBe(offered)
  })
})

describe('loaner booking protocol print in Cmd+K', () => {
  const booking = {
    id: 'booking-print-1',
    status: 'HANDED_OVER',
    plannedFrom: '2026-12-01T07:00:00.000Z',
    plannedTo: '2026-12-02T16:00:00.000Z',
    loanerVehicleId: 'loaner-1',
    customer: { id: 'customer-1', firstName: 'Alex', lastName: 'Example', companyName: null },
    loanerVehicle: { id: 'loaner-1', displayName: 'VW Golf' },
  } as unknown as LoanerBooking

  function printSection(role: FixtureRole) {
    const navigate = vi.fn()
    return buildPaletteContextSection(
      { entity: 'loaner_booking', id: booking.id },
      accessForRole(role),
      '',
      { loanerBooking: booking },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
  }

  it('prints the protocol from Cmd+K for back-office roles and withholds it from a technician', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    try {
      const salesSection = printSection('SALES')
      expect(salesSection?.items.map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.loanerBookingPrint])
      salesSection!.items[0]!.onSelect()
      expect(printSpy).toHaveBeenCalledTimes(1)

      expect(printSection('TECH')).toBeNull()
    } finally {
      printSpy.mockRestore()
    }
  })
})

describe('who had the loaner in Cmd+K (AUT-3984)', () => {
  function historyIds() {
    const section = buildPaletteContextSection(
      { entity: 'loaner_history', id: '' },
      accessForRole('SALES'),
      '',
      {},
      translations,
      {} as never,
    )
    return section?.items.map((item) => item.id) ?? []
  }

  afterEach(() => {
    window.history.replaceState(null, '', '/')
    document.body.innerHTML = ''
  })

  it('offers print only while an answer is on screen, whatever the URL says', () => {
    window.history.replaceState(null, '', '/workshop/loaner-vehicles/who-had?vehicle=v1&date=2026-01-01&time=10:00')
    expect(historyIds()).toEqual([ENTITY_ACTION_IDS.loanerHistoryExport])

    document.body.innerHTML = `<section ${WHO_HAD_ANSWER_ATTRIBUTE}></section>`
    expect(historyIds()).toEqual([ENTITY_ACTION_IDS.loanerHistoryPrint, ENTITY_ACTION_IDS.loanerHistoryExport])
  })
})

describe('tote slip print in Cmd+K (AUT-2058)', () => {
  it('prints the slip from Cmd+K on the slip page', () => {
    const navigate = vi.fn()
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    try {
      const section = buildPaletteContextSection(
        { entity: 'pick_tote_slip', id: 'order-1' },
        accessForRole('SALES'),
        '',
        {},
        translations,
        {
          workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
          customer: { navigate, onDelete: vi.fn(), t: translations.customers },
          vehicle: { navigate, t: translations.vehicles },
          estimate: { navigate },
          tyreSet: { navigate },
          creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
          salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        },
      )
      expect(section?.items.map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.pickToteSlipPrint])
      section!.items[0]!.onSelect()
      expect(printSpy).toHaveBeenCalledTimes(1)
    } finally {
      printSpy.mockRestore()
    }
  })
})

describe('planner day list print in Cmd+K (AUT-4145)', () => {
  it('prints the day list from Cmd+K on the day list page', () => {
    const navigate = vi.fn()
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    try {
      const section = buildPaletteContextSection(
        { entity: 'planner_day_list', id: '' },
        accessForRole('SALES'),
        '',
        {},
        translations,
        {
          workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
          customer: { navigate, onDelete: vi.fn(), t: translations.customers },
          vehicle: { navigate, t: translations.vehicles },
          estimate: { navigate },
          tyreSet: { navigate },
          creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
          salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        },
      )
      expect(section?.items.map((item) => item.id)).toEqual([ENTITY_ACTION_IDS.workshopPlannerDayListPrint])
      section!.items[0]!.onSelect()
      expect(printSpy).toHaveBeenCalledTimes(1)
    } finally {
      printSpy.mockRestore()
    }
  })
})

describe('loaner fleet vehicle maintenance in Cmd+K', () => {
  const fleet = [
    { id: 'loaner-1', displayName: 'Scala', status: 'AVAILABLE', active: true },
    { id: 'loaner-2', displayName: 'Golf', status: 'MAINTENANCE', active: true },
  ] as unknown as LoanerVehicle[]

  function fleetSection(
    role: FixtureRole,
    id: string,
    loanerBookings: LoanerBooking[] = [],
    damage: { loanerDamages?: LoanerDamage[]; repairLoanerDamages?: () => void } = {},
  ) {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'loaner_vehicle', id },
      accessForRole(role),
      '',
      { loanerFleet: fleet, loanerBookings, loanerDamages: damage.loanerDamages },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop, repairLoanerDamages: damage.repairLoanerDamages },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { ids: section?.items.map((item) => item.id) ?? [], items: section?.items ?? [], navigate }
  }

  // WHEN a reserved booking belongs to a car in preparation THEN Cmd+K offers no hand-over for it (AUT-2018).
  it('offers no hand-over for a reserved booking of a loaner in preparation', () => {
    const reserved = (loanerVehicleId: string) =>
      ({
        id: `booking-${loanerVehicleId}`,
        loanerVehicleId,
        status: 'RESERVED',
        plannedFrom: '2026-12-01T07:00:00.000Z',
        plannedTo: '2026-12-02T16:00:00.000Z',
        customerId: 'c1',
      }) as unknown as LoanerBooking
    const handOverIds = (id: string, status: string) => {
      fleet.find((vehicle) => vehicle.id === id)!.status = status as LoanerVehicle['status']
      return fleetSection('SALES', id, [reserved(id)]).ids.filter((item) => item.startsWith(ENTITY_ACTION_IDS.loanerBookingHandOver))
    }
    expect(handOverIds('loaner-1', 'AVAILABLE')).not.toEqual([])
    expect(handOverIds('loaner-1', 'PREPARATION')).toEqual([])
    fleet[0]!.status = 'AVAILABLE'
  })

  // WHEN an advisor opens Cmd+K on a bookable loaner THEN workshop, retire, edit and remove are offered and open the page action.
  it('offers the fleet maintenance actions and opens the loaner page with the action id', () => {
    const { ids, items, navigate } = fleetSection('SALES', 'loaner-1')
    expect(ids).toEqual(
      expect.arrayContaining([
        ENTITY_ACTION_IDS.loanerVehicleEdit,
        ENTITY_ACTION_IDS.loanerVehicleMaintenance,
        ENTITY_ACTION_IDS.loanerVehicleRetire,
        ENTITY_ACTION_IDS.loanerVehicleRemove,
      ]),
    )
    expect(ids).not.toContain(ENTITY_ACTION_IDS.loanerVehicleAvailable)
    items.find((item) => item.id === ENTITY_ACTION_IDS.loanerVehicleMaintenance)?.onSelect()
    expect(navigate).toHaveBeenCalledWith('/workshop/loaner-vehicles?vehicle=loaner-1&action=loanerVehicle.maintenance')
  })

  // AUT-3996: "Repariert" is in Cmd+K, one entry per known damage of the focused car.
  it('offers "repaired" per known damage of the focused loaner', () => {
    const loanerDamages = [{ id: 'damage-1', zone: 'REAR', note: 'Delle' }] as unknown as LoanerDamage[]
    const repaired = (role: FixtureRole, damage: { loanerDamages?: LoanerDamage[] }) =>
      fleetSection(role, 'loaner-1', [], damage).items.find((item) => item.id === ENTITY_ACTION_IDS.loanerDamageRepaired)
    expect(repaired('SALES', { loanerDamages })?.children?.map((child) => child.id)).toEqual([loanerDamageRepairedActionId('damage-1')])
    expect(repaired('TECH', { loanerDamages })).toBeUndefined()
    expect(repaired('SALES', {})).toBeUndefined()
  })

  it('offers "available again" instead of "in workshop" for a vehicle in the workshop', () => {
    const { ids } = fleetSection('ADMIN', 'loaner-2')
    expect(ids).toContain(ENTITY_ACTION_IDS.loanerVehicleAvailable)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.loanerVehicleMaintenance)
  })

  it('withholds the maintenance actions from a technician', () => {
    const { ids } = fleetSection('TECH', 'loaner-1')
    expect(ids).not.toContain(ENTITY_ACTION_IDS.loanerVehicleEdit)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.loanerVehicleRemove)
  })
})

describe('work order measurement, estimate and resume-waiting-tasks actions in Cmd+K', () => {
  const openOrder: WorkshopOrder = {
    id: 'order-est-1',
    order_number: 'WO-EST-1',
    status: 'IN_PROGRESS',
    purpose: 'CUSTOMER_REPAIR',
    vehicle_id: 'vehicle-1',
    odometer: 1000,
    fuel_level: 50,
    customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    vehicle: { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024 },
    tasks: [
      {
        id: 'task-wait',
        title: 'Brake pads',
        lineItemsVersion: 0,
        status: 'WAITING_CUSTOMER',
        done: false,
        lineItems: [],
      },
    ],
    createdAt: '2026-01-01T12:00:00Z',
  }

  const sentEstimate: WorkshopEstimate = {
    id: 'est-1',
    workshop_order_id: 'order-est-1',
    estimate_number: 'KV-2026-0001',
    live_total_gross: '216.00',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: 'v1',
        approval: null,
        revoked_approvals: [],
        version: 1,
        status: 'SENT',
        sent_at: '2026-10-10T08:05:00.000Z',
        sent_channel: null,
        valid_from: null,
        valid_until: '2026-10-24T08:05:00.000Z',
        total_net: '180.00',
        total_tax: '36.00',
        total_gross: '216.00',
        snapshot_sha256: null,
        legal_text_version: null,
        retain_until: null,
        legal_hold: false,
        pdf_generated_at: '2026-10-10T08:05:00.000Z',
        pdf_generation_error: null,
        customer_questions: [],
      },
    ],
    overrun_warning: null,
    send_enabled: true,
    customer_send_blockers: [],
    overrun_threshold_pct: '15.00',
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
    intake_question_required: false,
    remote_link_blocked: false,
    remote_link_order_possible: false,
  }

  function buildOrderSection(
    role: TestRole,
    workOrderEstimate: WorkshopEstimate | null = null,
    noticeCode: NonNullable<WorkshopOrder['ready_email_notice']>['code'] | null = null,
    rescheduleNoticePending = false,
    workOrderDraftHasNoLines = false,
    orderOverrides: Partial<WorkshopOrder> = {},
  ) {
    const navigate = vi.fn()
    const baseOrder = rescheduleNoticePending
      ? { ...openOrder, status: 'SCHEDULED' as const, reschedule_notice_from_start_at: '2026-12-01T08:00:00.000Z' }
      : openOrder
    const shown = { ...baseOrder, ...orderOverrides }
    const section = buildPaletteContextSection(
      { entity: 'workshop_order', id: openOrder.id },
      accessForRole(role),
      '',
      {
        order: noticeCode ? { ...shown, ready_email_notice: { code: noticeCode, message: '' } } : shown,
        workOrderEstimate,
        workOrderDraftHasNoLines,
      },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { items: section?.items ?? [], navigate }
  }

  it('does not offer sending a draft without lines from Cmd+K (AUT-1932)', () => {
    const draft: WorkshopEstimate = {
      ...sentEstimate,
      versions: [{ ...sentEstimate.versions[0]!, status: 'DRAFT' }],
    }
    const withLines = buildOrderSection('SALES', draft).items.map((item) => item.id)
    const withoutLines = buildOrderSection('SALES', draft, null, false, true).items.map((item) => item.id)
    expect(withLines).toContain(ENTITY_ACTION_IDS.workOrderSendEstimate)
    expect(withoutLines).not.toContain(ENTITY_ACTION_IDS.workOrderSendEstimate)
  })

  it('offers measurement import, create estimate, and resume waiting tasks for SALES and navigates with ?action', () => {
    const { items, navigate } = buildOrderSection('SALES', null)
    const ids = items.map((item) => item.id)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderImportMeasurement)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderCreateEstimate)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderResumeWaitingTasks)

    items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderImportMeasurement)?.onSelect()
    items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderCreateEstimate)?.onSelect()
    items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderResumeWaitingTasks)?.onSelect()

    expect(navigate.mock.calls).toEqual([
      ['/workshop/orders/order-est-1?action=workOrder.importMeasurement'],
      ['/workshop/orders/order-est-1?action=workOrder.createEstimate'],
      ['/workshop/orders/order-est-1?action=workOrder.resumeWaitingTasks'],
    ])
  })

  it('offers the ready notice actions by notice code and opens the order with ?action (AUT-2028)', () => {
    const { items, navigate } = buildOrderSection('SALES', null, 'BLOCKED_EMAIL_NOT_CONFIRMED')
    const ids = items.map((item) => item.id)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderConfirmReadyEmail)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderReadyPhoneInformed)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderResendReadyEmail)

    items.find((item) => item.id === ENTITY_ACTION_IDS.workOrderReadyPhoneInformed)?.onSelect()
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-est-1?action=workOrder.readyPhoneInformed')
  })

  it('offers "Kunde informieren" for an open reschedule case and opens the order with ?action (AUT-2078)', () => {
    const { items, navigate } = buildOrderSection('SALES', null, null, true)
    const item = items.find((entry) => entry.id === ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer)
    expect(item).toBeDefined()
    item?.onSelect()
    expect(navigate).toHaveBeenCalledWith('/workshop/orders/order-est-1?action=workOrder.informRescheduledCustomer')

    const closed = buildOrderSection('SALES', null, null, false).items.map((entry) => entry.id)
    expect(closed).not.toContain(ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer)
    const tech = buildOrderSection('TECH', null, null, true).items.map((entry) => entry.id)
    expect(tech).not.toContain(ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer)
  })

  it('hides "Kunde informieren" once the order left SCHEDULED, even with an old marker (AUT-2649)', () => {
    const marker = { reschedule_notice_from_start_at: '2026-12-01T08:00:00.000Z' }
    const ids = (status: WorkshopOrder['status']) =>
      buildOrderSection('SALES', null, null, true, false, { ...marker, status }).items.map((entry) => entry.id)
    expect(ids('SCHEDULED')).toContain(ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer)
    for (const status of ['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED'] as const) {
      expect(ids(status)).not.toContain(ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer)
    }
  })

  it('withholds the ready notice actions from TECH and without a notice', () => {
    const tech = buildOrderSection('TECH', null, 'FAILED').items.map((item) => item.id)
    expect(tech).not.toContain(ENTITY_ACTION_IDS.workOrderResendReadyEmail)
    expect(tech).not.toContain(ENTITY_ACTION_IDS.workOrderReadyPhoneInformed)
    const none = buildOrderSection('SALES', null, null).items.map((item) => item.id)
    expect(none).not.toContain(ENTITY_ACTION_IDS.workOrderReadyPhoneInformed)
  })

  it('offers revise, recordDecision, and downloadPdf when estimate has a SENT version', () => {
    const { items } = buildOrderSection('ADMIN', sentEstimate)
    const ids = items.map((item) => item.id)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderReviseEstimate)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderRecordEstimateDecision)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderCreateEstimate)
  })

  it('offers ACCOUNTING only the estimate PDF, no estimate change, resume or importMeasurement (AUT-2406, AUT-3896)', () => {
    const { items } = buildOrderSection('ACCOUNTING', sentEstimate)
    const ids = items.map((item) => item.id)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderImportMeasurement)
    expect(buildOrderSection('SALES', sentEstimate).items.map((item) => item.id)).toContain(
      ENTITY_ACTION_IDS.workOrderImportMeasurement,
    )
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderReviseEstimate)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderRecordEstimateDecision)
    expect(ids).toContain(ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderSendEstimate)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderChangeEstimateDecision)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderResumeWaitingTasks)
  })

  it('withholds measurement import and estimate actions from TECH', () => {
    const { items } = buildOrderSection('TECH', sentEstimate)
    const ids = items.map((item) => item.id)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderImportMeasurement)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderReviseEstimate)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.workOrderResumeWaitingTasks)
  })
})

describe('vehicle notices in Cmd+K (AUT-642)', () => {
  const vehicle = { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020 } as never
  const notices = [
    { id: 'aaaa-1111', type: 'RECALL', status: 'OPEN', title: 'Synthetic recall', external_ref: 'SYN-9' },
    { id: 'bbbb-2222', type: 'REMARK', status: 'OPEN', title: 'Synthetic remark', external_ref: null },
  ] as never[]

  function vehicleSection(role: string, vehicleNotices = notices) {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'vehicle', id: 'veh-1' },
      accessForRole(role as FixtureRole),
      '',
      { vehicle, vehicleNotices } as never,
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, pathname: '/vehicles/veh-1', t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { items: section?.items ?? [], navigate }
  }

  // WHEN a back-office user opens Cmd+K on the vehicle THEN the notice actions open the page dialog by action id.
  it('offers add, edit, done and dismiss with one child per matching open notice', () => {
    const { items, navigate } = vehicleSection('SALES')
    const byId = (id: string) => items.find((item) => item.id === id)

    byId(ENTITY_ACTION_IDS.vehicleCampaignAdd)?.onSelect()
    byId(ENTITY_ACTION_IDS.vehicleNoticeAdd)?.onSelect()
    byId(ENTITY_ACTION_IDS.vehicleNoticeEdit)?.children?.[0]?.onSelect()
    byId(ENTITY_ACTION_IDS.vehicleNoticeMarkDone)?.children?.[0]?.onSelect()
    byId(ENTITY_ACTION_IDS.vehicleNoticeDismiss)?.children?.[1]?.onSelect()

    expect(byId(ENTITY_ACTION_IDS.vehicleNoticeEdit)?.children).toHaveLength(1)
    expect(byId(ENTITY_ACTION_IDS.vehicleNoticeMarkDone)?.children).toHaveLength(1)
    expect(byId(ENTITY_ACTION_IDS.vehicleNoticeDismiss)?.children).toHaveLength(2)
    expect(navigate.mock.calls).toEqual([
      ['/vehicles/veh-1?action=vehicle.campaignAdd', { replace: false }],
      ['/vehicles/veh-1?action=vehicle.noticeAdd', { replace: false }],
      ['/vehicles/veh-1?action=vehicle.noticeEdit.bbbb2222', { replace: false }],
      ['/vehicles/veh-1?action=vehicle.noticeMarkDone.aaaa1111', { replace: false }],
      ['/vehicles/veh-1?action=vehicle.noticeDismiss.bbbb2222', { replace: false }],
    ])
  })

  it('withholds the notice actions from a technician and hides per-notice items without open notices', () => {
    const technician = vehicleSection('TECH').items.map((item) => item.id)
    expect(technician).not.toContain(ENTITY_ACTION_IDS.vehicleNoticeAdd)
    expect(technician).not.toContain(ENTITY_ACTION_IDS.vehicleCampaignAdd)
    expect(technician).not.toContain(ENTITY_ACTION_IDS.vehicleNoticeDismiss)

    const none = vehicleSection('SALES', []).items.map((item) => item.id)
    expect(none).toContain(ENTITY_ACTION_IDS.vehicleNoticeAdd)
    expect(none).not.toContain(ENTITY_ACTION_IDS.vehicleNoticeEdit)
  })

  // WHEN an advisor picks "add campaign task" on the order THEN the page runs it with the notice id.
  it('opens the order page with the add-campaign-task child and hides it without targets', () => {
    const order = {
      id: 'order-1', order_number: 'WO-1', status: 'IN_PROGRESS', vehicle_id: 'veh-1', tasks: [],
      vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', year: 2020 },
      customer: { id: 'c-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example' },
    } as unknown as WorkshopOrder
    const build = (noticeTargets: { id: string; label: string }[]) => {
      const navigate = vi.fn()
      const section = buildPaletteContextSection(
        { entity: 'workshop_order', id: order.id }, accessForRole('SALES'), '', { order, noticeTargets },
        translations,
        {
          workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
          customer: { navigate, onDelete: vi.fn(), t: translations.customers },
          vehicle: { navigate, t: translations.vehicles },
          estimate: { navigate },
          tyreSet: { navigate },
          creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
          salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        },
      )
      return { item: section?.items.find((entry) => entry.id === ENTITY_ACTION_IDS.workOrderAddNoticeTask), navigate }
    }

    const withTarget = build([{ id: 'aaaa-1111', label: 'Recall SYN-9 Synthetic recall' }])
    withTarget.item?.children?.[0]?.onSelect()
    expect(withTarget.navigate).toHaveBeenCalledWith('/workshop/orders/order-1?action=workOrder.addNoticeTask.aaaa1111')
    expect(build([]).item).toBeUndefined()
  })
})

describe('invoice workshop order action in Cmd+K', () => {
  const baseInvoice = {
    id: 'inv-1',
    status: 'DRAFT',
    invoice_number: null,
    workshop_order_id: 'wo-9',
  } as unknown as Invoice

  it.each([
    ['workshop draft', baseInvoice, 'OWNER', true],
    ['workshop draft for sales', baseInvoice, 'SALES', true],
    ['workshop draft without order read access', baseInvoice, 'TECH', false],
    ['finalized workshop invoice', { ...baseInvoice, status: 'FINALIZED' } as Invoice, 'OWNER', false],
    ['draft without workshop order', { ...baseInvoice, workshop_order_id: null } as Invoice, 'OWNER', false],
  ] as const)('%s', (_name, invoice, role, listed) => {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'invoice', id: invoice.id }, accessForRole(role), '', { invoice }, translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        invoice: { onDownloadPdf: vi.fn(), navigate },
      },
    )
    const item = section?.items.find((entry) => entry.id === ENTITY_ACTION_IDS.invoiceOpenWorkshopOrder)
    if (!listed) {
      expect(item).toBeUndefined()
      return
    }
    expect(item?.label).toBe('Im Werkstattauftrag ausstellen')
    item!.onSelect()
    expect(navigate.mock.calls).toEqual([['/workshop/orders/wo-9?action=workOrder.issueInvoice']])
  })
})

describe('vendor palette context (AUT-1835)', () => {
  function vendorSection(isActive: boolean) {
    const navigate = vi.fn()
    const onSetActive = vi.fn()
    const vendor = { id: 'vendor-1', name: 'Nordteile', is_active: isActive } as Vendor
    const section = buildPaletteContextSection(
      { entity: 'vendor', id: vendor.id }, accessForRole('ADMIN'), '', { vendor }, translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
        vendor: { navigate, onDelete: vi.fn(), onSetActive },
      },
    )
    return { section, onSetActive }
  }

  it('offers deactivation and a new purchase order for an active vendor', () => {
    const { section, onSetActive } = vendorSection(true)
    const ids = section!.items.map((item) => item.id)
    expect(ids).toContain('vendor.newPurchaseOrder')
    const toggle = section!.items.find((item) => item.id === 'vendor.toggleActive')
    expect(toggle?.label).toBe('Deaktivieren')
    toggle!.onSelect()
    expect(onSetActive).toHaveBeenCalledWith('vendor-1', false)
  })

  it('offers reactivation and no new purchase order for an inactive vendor', () => {
    const { section, onSetActive } = vendorSection(false)
    expect(section!.items.map((item) => item.id)).not.toContain('vendor.newPurchaseOrder')
    expect(section!.items.map((item) => item.id)).not.toContain('vendor.newPurchaseBill')
    const toggle = section!.items.find((item) => item.id === 'vendor.toggleActive')
    expect(toggle?.label).toBe('Aktivieren')
    toggle!.onSelect()
    expect(onSetActive).toHaveBeenCalledWith('vendor-1', true)
  })
})

describe('vehicle palette context: VIN copy (AUT-1761)', () => {
  function vehicleSection(vin: string | null) {
    const vehicle = { id: 'veh-1', make: 'Audi', model: 'A3', year: 2020, vin, plate: 'W-7741UA' } as never
    return buildPaletteContextSection(
      { entity: 'vehicle', id: 'veh-1' },
      accessForRole('OWNER'),
      '',
      { vehicle },
      translations,
      { vehicle: { navigate: vi.fn(), t: translations.vehicles } } as never,
    )
  }

  beforeEach(() => {
    vi.spyOn(toast, 'success').mockImplementation(() => 1)
    vi.spyOn(toast, 'error').mockImplementation(() => 1)
  })
  afterEach(() => vi.restoreAllMocks())

  it('offers VIN copy for a vehicle with a VIN, copies it and confirms with a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const item = vehicleSection('WAUZZZ8V1KA123456')?.items.find((entry) => entry.id === ENTITY_ACTION_IDS.vehicleCopyVin)
    expect(item?.label).toBe('FIN kopieren')
    item!.onSelect()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('FIN kopiert.'))
    expect(writeText).toHaveBeenCalledWith('WAUZZZ8V1KA123456')
    vi.unstubAllGlobals()
  })

  it('reports a failed copy with an error toast', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    vehicleSection('WAUZZZ8V1KA123456')!.items.find((entry) => entry.id === ENTITY_ACTION_IDS.vehicleCopyVin)!.onSelect()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('FIN')))
    vi.unstubAllGlobals()
  })

  it('does not offer VIN copy without a VIN', () => {
    const ids = vehicleSection(null)?.items.map((entry) => entry.id) ?? []
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehicleCopyVin)
  })
})

describe('customer privacy palette entry (AUT-2736)', () => {
  function customerSection(role: TestRole, query = '', customerErasure?: CustomerErasureStatus) {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'customer', id: 'customer-1' }, accessForRole(role), query,
      { customer: { id: 'customer-1', type: 'PRIVATE', first_name: 'Alex', last_name: 'Example', vehicles: [] } as never, customerErasure },
      translations,
      {
        workshop: { navigate, generatePdf: {} as never, t: translations.workshop },
        customer: { navigate, onDelete: vi.fn(), t: translations.customers },
        vehicle: { navigate, t: translations.vehicles },
        estimate: { navigate },
        tyreSet: { navigate },
        creditNote: { t: translations.finance, generateAndDownload: vi.fn() },
        salesOrder: { navigate, onDelete: vi.fn(), t: translations.sales },
      },
    )
    return { section, navigate }
  }

  it('offers one entry that opens the consent tab, without claiming that a signature can be requested', () => {
    const { section, navigate } = customerSection('OWNER')
    const items = section?.items.filter((item) => item.id.startsWith('customer.privacy')) ?? []
    expect(items.map((item) => [item.id, item.label])).toEqual([['customer.privacy.open', 'Datenschutzerklärung öffnen']])
    items[0]!.onSelect()
    expect(navigate).toHaveBeenCalledWith('/customers/customer-1?tab=consent')
  })

  it('offers it only to roles that may read the consent ledger', () => {
    expect(customerSection('TECH').section?.items.some((item) => item.id === 'customer.privacy.open')).toBe(false)
  })

  it('offers the GDPR actions to administrators, found by "DSGVO" and "Auskunft" (AUT-2820)', () => {
    expect(customerSection('OWNER', 'Auskunft').section?.items.map((item) => item.id)).toContain('customer.gdprAccess')
    const { section, navigate } = customerSection('OWNER', 'DSGVO')
    const items = section?.items.filter((item) => item.id.startsWith('customer.gdpr')) ?? []
    expect(items.map((item) => item.id)).toEqual([
      'customer.gdprAccess',
      'customer.gdprExport',
      'customer.gdprErase',
      'customer.gdprRequestErasure',
    ])
    items[2]!.onSelect()
    expect(navigate).toHaveBeenCalledWith('/customers/customer-1?action=customer.gdprErase')
  })

  it.each([
    ['no request', null, null, ['customer.gdprRequestErasure']],
    ['an unanswered request', '2026-12-01T12:00:00.000Z', null, ['customer.gdprCompleteResponse']],
    ['an answered request', '2026-12-01T12:00:00.000Z', '2026-12-02T12:00:00.000Z', []],
  ])('offers only the open erasure step with %s (AUT-2819)', (_name, erasureRequestedAt, erasureResponseCompletedAt, expected) => {
    const { section } = customerSection('OWNER', 'DSGVO', { erasureRequestedAt, erasureResponseCompletedAt } as CustomerErasureStatus)
    const steps = ['customer.gdprRequestErasure', 'customer.gdprCompleteResponse']
    expect(section?.items.map((item) => item.id).filter((id) => steps.includes(id))).toEqual(expected)
  })

  it.each(['SALES', 'ACCOUNTING', 'TECH'] as const)('offers no GDPR action to %s', (role) => {
    expect(customerSection(role).section?.items.some((item) => item.id.startsWith('customer.gdpr')) ?? false).toBe(false)
  })

  it('offers "Freie Rechnung" with the customer preselected (AUT-3333)', () => {
    const { section, navigate } = customerSection('SALES')
    const item = section?.items.find((entry) => entry.id === 'customer.newFreeInvoice')
    expect(item?.label).toBe('Freie Rechnung')
    item!.onSelect()
    expect(navigate).toHaveBeenCalledWith('/sales/invoices?customerId=customer-1&action=invoice.createFree')
  })

  it('offers no "Freie Rechnung" to ACCOUNTING (AUT-3333)', () => {
    expect(customerSection('ACCOUNTING').section?.items.some((item) => item.id === 'customer.newFreeInvoice') ?? false).toBe(false)
  })
})

describe('order file palette context (AUT-4579)', () => {
  const ids = (entity: 'purchase_order' | 'vendor', records: object, navigate = vi.fn()) => {
    const section = buildPaletteContextSection(
      { entity, id: 'record-1' },
      accessForRole('ADMIN'),
      '',
      records as never,
      translations,
      { [entity === 'vendor' ? 'vendor' : 'purchaseOrder']: { navigate, onDelete: vi.fn() } } as never,
    )
    return section?.items ?? []
  }

  it.each([
    [false, true],
    [true, false],
  ])('WHEN ordering by file is %s THEN send and mark as sent are offered: %s', (perFile, offered) => {
    const purchaseOrder = { id: 'record-1', order_number: 'B-1', status: 'DRAFT', items: [{ id: 'i' }], unbilledCount: 0, perFile }
    const listed = ids('purchase_order', { purchaseOrder }).map((item) => item.id)
    expect(listed.includes(ENTITY_ACTION_IDS.purchaseOrderMarkAsSent)).toBe(offered)
    expect(listed.includes(ENTITY_ACTION_IDS.purchaseOrderSend)).toBe(offered)
  })

  it('WHEN a supplier is open THEN adding a setting or format opens the ordering tab', () => {
    const navigate = vi.fn()
    const items = ids('vendor', { vendor: { id: 'record-1', name: 'Hella' } }, navigate)
    items.find((item) => item.id === ENTITY_ACTION_IDS.vendorOrderSettingAdd)?.onSelect()
    items.find((item) => item.id === ENTITY_ACTION_IDS.vendorOrderFormatAdd)?.onSelect()
    expect(navigate.mock.calls).toEqual([
      ['/vendors/record-1?tab=ordering&add=setting'],
      ['/vendors/record-1?tab=ordering&add=format'],
    ])
  })
})

describe('sold stock vehicle palette context (AUT-3598)', () => {
  const car = { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, mileage: 1000 }
  const sold = {
    ...car,
    stock_status: null,
    inventory_role: 'CUSTOMER',
    sales: [{ status: 'INVOICED' }],
    sold_sale: {
      id: 'sale-1', sale_number: 'VS-1', sold_on: '2026-01-20T10:00:00.000Z', buyer_name: 'Susi Sorglos',
      sale_price: '24000.00', days_to_sell: 41, invoice: { id: 'inv-1', invoice_number: 'RE-1' },
    },
  }

  function actionIds(record: typeof sold | (typeof car & { stock_status: string; inventory_role: string })) {
    const navigate = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: record.id },
      accessForRole('ADMIN'),
      '',
      { vehicleStock: record },
      translations,
      { vehicleStock: { navigate, startPrep: vi.fn(), openCostDialog: vi.fn() } } as unknown as Parameters<typeof buildPaletteContextSection>[5],
    )
    return (section?.items ?? []).map((item) => item.id)
  }

  it('WHEN the car is sold THEN Cmd+K offers back and add cost, but no listing, prep or sell', () => {
    const ids = actionIds(sold)

    expect(ids).toContain(ENTITY_ACTION_IDS.vehicleStockBack)
    expect(ids).toContain(ENTITY_ACTION_IDS.vehicleStockCostAdd)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehicleStockListing)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehicleStockPrep)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.vehicleStockSell)
  })

  it('WHEN the car is in stock THEN Cmd+K offers the listing and sell', () => {
    const ids = actionIds({ ...car, stock_status: 'IN_STOCK', inventory_role: 'USED' })

    expect(ids).toContain(ENTITY_ACTION_IDS.vehicleStockListing)
    expect(ids).toContain(ENTITY_ACTION_IDS.vehicleStockSell)
  })
})

describe('vehicle data fetch in Cmd+K (AUT-3644)', () => {
  const vehicle = { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024, vin: 'WVWZZZSYNTH000001' }
  const items = (vehicleIdentityAvailable: boolean, navigate = vi.fn()) =>
    buildPaletteContextSection(
      { entity: 'vehicle', id: vehicle.id }, accessForRole('ADMIN'), '',
      { vehicle, vehicleIdentityAvailable } as never, translations,
      { vehicle: { navigate, t: translations.vehicles } } as never,
    )?.items ?? []

  it('offers the fetch with a data provider and opens it on the vehicle file', () => {
    const navigate = vi.fn()
    const action = items(true, navigate).find((item) => item.id === 'vehicle.fetchData')

    action?.onSelect()

    expect(navigate).toHaveBeenCalledWith('/vehicles/vehicle-1?action=vehicle.fetchData', { replace: false })
  })

  it('offers nothing without a provider', () => {
    expect(items(false).map((item) => item.id)).not.toContain('vehicle.fetchData')
  })
})

it('WHEN the open page offers a step itself THEN Cmd+K lists it once, as the page runs it', () => {
  const vehicle = { id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2024, vin: 'WVWZZZSYNTH000001' }
  const fromPalette = vi.fn()
  const fromPage = vi.fn()
  const build = (mounted: Parameters<typeof buildPaletteContextSection>[6]) =>
    buildPaletteContextSection(
      { entity: 'vehicle', id: vehicle.id }, accessForRole('ADMIN'), '',
      { vehicle, vehicleIdentityAvailable: true } as never, translations,
      { vehicle: { navigate: fromPalette, t: translations.vehicles } } as never, mounted,
    )?.items ?? []
  const before = build([])
  const step = before.find((item) => item.id === 'vehicle.fetchData')!
  const after = build([{ ...step, onSelect: fromPage }])
  expect(after).toHaveLength(before.length)
  after.find((item) => item.id === step.id)!.onSelect()
  expect(fromPage).toHaveBeenCalledTimes(1)
  expect(fromPalette).not.toHaveBeenCalled()
})
