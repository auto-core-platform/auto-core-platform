import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { buildPaletteContextSection } from '@/components/global-search/build-palette-context-section'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import type { PaletteContextTranslations } from '@/components/global-search/use-palette-context-translations'
import { getErrorMessage } from '@/api/api-error'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import errorsDe from '../../../../../locales/de/errors.json'
import errorsEn from '../../../../../locales/en/errors.json'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import { executeEntityAction, filterEntityActions } from './entity-action'
import baseline from './registry-parity.baseline.json'
import {
  createVehiclePurchaseActions,
  createVehicleSaleActions,
  createVehicleStockDeleteDraftAction,
  vehicleSaleBackLabel,
  createVehicleStockDetailActions,
  createVehicleStockListActions,
} from './vehicle-stock-actions'

registerGermanUiForTests()

const vehicleStockT = ((key: string) => key) as TFunction<'vehicleStock'>
const passthroughT = ((key: string) => key) as unknown as TFunction<never>

describe('Vehicle stock registry actions (AUT-708)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('has no grandfathered buttons on the four migrated vehicle-stock files', () => {
    expect(
      baseline.filter((entry) =>
        /^pages\/vehicle-stock\/(VehicleStockDetail|VehicleStockList|VehiclePurchasePage|VehicleSaleHeader)\.tsx/.test(
          entry,
        ),
      ),
    ).toEqual([])
  })

  it('matches VehicleStockDetail enabled/disabled actions in Cmd+K for IN_STOCK, RESERVED, and SOLD', () => {
    const translations: PaletteContextTranslations = {
      nav: passthroughT,
      workshop: passthroughT,
      customers: passthroughT,
      vehicles: passthroughT,
      finance: passthroughT,
      sales: passthroughT,
      hr: passthroughT,
      vehicleStock: vehicleStockT,
      inventory: passthroughT,
    }
    const runContexts = {
      workshop: {} as never,
      customer: {} as never,
      vehicle: {} as never,
      estimate: {} as never,
      tyreSet: {} as never,
      creditNote: {} as never,
      salesOrder: {} as never,
      vehicleStock: { navigate: vi.fn(), startPrep: vi.fn(), openCostDialog: vi.fn() },
    }

    const inStockSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      accessForRole('ADMIN'),
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'IN_STOCK' } as never },
      translations,
      runContexts,
    )
    expect(inStockSection?.items.map((item) => ({ id: item.id, disabled: item.disabled }))).toEqual([
      { id: 'vehicleStock.back', disabled: false },
      { id: 'vehicleStock.listing', disabled: false },
      { id: 'vehicleStock.stockPrep', disabled: false },
      { id: 'vehicleStock.testDrive', disabled: false },
      { id: 'vehicleStock.sell', disabled: false },
      { id: 'vehicleStock.costAdd', disabled: false },
    ])

    const reservedSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      accessForRole('SALES'),
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'RESERVED' } as never },
      translations,
      runContexts,
    )
    expect(reservedSection?.items.map((item) => item.id)).toEqual([
      'vehicleStock.back',
      'vehicleStock.listing',
      'vehicleStock.stockPrep',
      'vehicleStock.testDrive',
      'vehicleStock.sell',
      'vehicleStock.costAdd',
    ])

    const soldSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      accessForRole('ADMIN'),
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'SOLD' } as never },
      translations,
      runContexts,
    )
    expect(soldSection?.items.map((item) => ({ id: item.id, disabled: item.disabled }))).toEqual([
      { id: 'vehicleStock.back', disabled: false },
      { id: 'vehicleStock.listing', disabled: false },
      { id: 'vehicleStock.stockPrep', disabled: true },
      { id: 'vehicleStock.testDrive', disabled: true },
      { id: 'vehicleStock.sell', disabled: true },
    ])
  })

  it.each([
    { status: 'IN_STOCK', role: 'ADMIN', offered: true },
    { status: 'RESERVED', role: 'SALES', offered: true },
    { status: 'IN_PREP', role: 'ADMIN', offered: true },
    { status: 'ON_ORDER', role: 'ADMIN', offered: false },
    { status: 'SOLD', role: 'ADMIN', offered: false },
    { status: 'IN_STOCK', role: 'TECH', offered: false },
    { status: 'IN_STOCK', role: 'ACCOUNTING', offered: false },
  ] as const)('offers "Kosten erfassen" in Cmd+K for $role on $status: $offered', ({ status, role, offered }) => {
    const openCostDialog = vi.fn()
    const section = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      accessForRole(role),
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: status } as never },
      {
        nav: passthroughT, workshop: passthroughT, customers: passthroughT, vehicles: passthroughT,
        finance: passthroughT, sales: passthroughT, hr: passthroughT, vehicleStock: vehicleStockT, inventory: passthroughT,
      },
      {
        workshop: {} as never, customer: {} as never, vehicle: {} as never, estimate: {} as never,
        tyreSet: {} as never, creditNote: {} as never, salesOrder: {} as never,
        vehicleStock: { navigate: vi.fn(), startPrep: vi.fn(), openCostDialog },
      },
    )
    const item = section?.items.find((entry) => entry.id === 'vehicleStock.costAdd')
    expect(Boolean(item)).toBe(offered)
    if (item) {
      item.onSelect()
      expect(openCostDialog).toHaveBeenCalledTimes(1)
    }
  })

  it('keeps received purchase and unfinished sale actions visible but disabled in Cmd+K', () => {
    const { back, receive } = createVehiclePurchaseActions(vehicleStockT)
    const received = mapRegistryActionsToPalette(
      [back, receive],
      accessForRole('ADMIN'),
      { id: 'pur-1', isDraft: false },
      { navigate: vi.fn(), receive: vi.fn() },
      () => '',
    )
    expect(received.map((item) => ({ id: item.id, disabled: item.disabled }))).toEqual([
      { id: 'vehiclePurchase.back', disabled: false },
      { id: 'vehiclePurchase.receive', disabled: true },
    ])

    const { back: saleBack, downloadKaufvertrag, finalize } = createVehicleSaleActions(vehicleStockT)
    const notReady = {
      id: 'sale-1',
      vehicleId: 'veh-1',
      isDraft: false,
      isCancelled: false,
      isFinalizing: true,
      isDownloading: false,
      isSaving: true,
    }
    const saleItems = mapRegistryActionsToPalette(
      [saleBack, downloadKaufvertrag, finalize],
      accessForRole('ADMIN'),
      notReady,
      { navigate: vi.fn(), onDownload: vi.fn(), onFinalize: vi.fn() },
      () => '',
    )
    expect(saleItems.map((item) => ({ id: item.id, disabled: item.disabled }))).toEqual([
      { id: 'vehicleSale.back', disabled: false },
      { id: 'vehicleSale.downloadKaufvertrag', disabled: true },
      { id: 'vehicleSale.finalize', disabled: true },
    ])
    const navigate = vi.fn()
    saleBack.run(notReady, { navigate, onDownload: vi.fn(), onFinalize: vi.fn() })
    expect(navigate).toHaveBeenCalledWith('/vehicle-stock/veh-1')
    expect(saleItems.find((item) => item.id === 'vehicleSale.back')?.label).toBe(
      vehicleSaleBackLabel(vehicleStockT, 'veh-1'),
    )
    const listBack = mapRegistryActionsToPalette(
      [saleBack],
      accessForRole('ADMIN'),
      { ...notReady, vehicleId: '' },
      { navigate, onDownload: vi.fn(), onFinalize: vi.fn() },
      () => '',
    )
    expect(listBack[0]?.label).toBe(vehicleSaleBackLabel(vehicleStockT, ''))
  })

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['TECH', false],
    [null, false],
  ] as const)('gates vehicle stock, purchase, and sale actions for %s (allowed: %s)', (role, allowed) => {
    const listActions = Object.values(createVehicleStockListActions(vehicleStockT))
    const detailActions = Object.values(createVehicleStockDetailActions(vehicleStockT))
    const purchaseActions = Object.values(createVehiclePurchaseActions(vehicleStockT))
    const saleActions = Object.values(createVehicleSaleActions(vehicleStockT))

    expect(filterEntityActions(listActions, accessForRole(role), {}).length > 0).toBe(allowed)
    expect(
      filterEntityActions(detailActions, accessForRole(role), {
        id: 'veh-1',
        year: 2021,
        make: 'Audi',
        model: 'A4',
        mileage: 1000,
        stock_status: 'IN_STOCK',
      }).length > 0,
    ).toBe(allowed)
    expect(
      filterEntityActions(purchaseActions, accessForRole(role), { id: 'pur-1', isDraft: true }).length > 0,
    ).toBe(allowed)
    expect(
      filterEntityActions(saleActions, accessForRole(role), {
        id: 'sale-1',
        vehicleId: 'veh-1',
        isDraft: true,
        isCancelled: false,
        isFinalizing: false,
        isDownloading: false,
        isSaving: false,
      }).length > 0,
    ).toBe(allowed)
  })

  it('enables receive on draft purchases and finalize/download on draft sales only when ready', () => {
    const { receive } = createVehiclePurchaseActions(vehicleStockT)
    expect(receive.isEnabled({ id: 'pur-1', isDraft: true })).toBe(true)
    expect(receive.isEnabled({ id: '', isDraft: true })).toBe(false)
    expect(receive.isEnabled({ id: 'pur-1', isDraft: false })).toBe(false)

    const { downloadKaufvertrag, finalize } = createVehicleSaleActions(vehicleStockT)
    const draftSale = {
      id: 'sale-1',
      vehicleId: 'veh-1',
      isDraft: true,
      isCancelled: false,
      isFinalizing: false,
      isDownloading: false,
      isSaving: false,
    }
    expect(downloadKaufvertrag.isEnabled(draftSale)).toBe(true)
    expect(finalize.isEnabled(draftSale)).toBe(true)
    expect(downloadKaufvertrag.isEnabled({ ...draftSale, isCancelled: true })).toBe(false)
    expect(finalize.isEnabled({ ...draftSale, isDraft: false })).toBe(false)
    expect(finalize.isEnabled({ ...draftSale, isSaving: true })).toBe(false)
  })

  it('shows the registry confirm dialog before deleting a draft purchase', () => {
    const onDeleteDraft = vi.fn()
    const deleteAction = createVehicleStockDeleteDraftAction(((key: string) => {
      if (key === 'shared.delete') return deVehicleStock.shared.delete
      if (key === 'stockList.deleteDraftTitle') return deVehicleStock.stockList.deleteDraftTitle
      if (key === 'stockList.deleteDraftConfirm') return deVehicleStock.stockList.deleteDraftConfirm
      return key
    }) as TFunction<'vehicleStock'>)

    render(<EntityActionConfirmHost />)

    act(() => {
      executeEntityAction(deleteAction, { draft_purchase_id: 'pur-1' }, { onDeleteDraft })
    })

    expect(onDeleteDraft).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deVehicleStock.stockList.deleteDraftTitle)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deVehicleStock.stockList.deleteDraftConfirm)

    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.shared.delete }))
    expect(onDeleteDraft).toHaveBeenCalledWith('pur-1')
  })
})

describe('vehicle stock site change (AUT-3590)', () => {
  const { moveSite } = createVehicleStockDetailActions(((key: string) => key) as never)
  const record = { id: 'veh-1', stock_status: 'IN_PREP', mileage: null, year: 2020, make: 'Audi', model: 'A4' }

  it('WHEN the user has another site THEN the action opens the move dialog, also during a preparation', () => {
    const navigate = vi.fn()
    expect(moveSite.isEnabled(record)).toBe(false)
    expect(moveSite.isEnabled({ ...record, hasOtherSite: true })).toBe(true)
    expect(moveSite.isEnabled({ ...record, hasOtherSite: true, stock_status: 'SOLD' })).toBe(false)

    void moveSite.run(record, { navigate, startPrep: vi.fn() })

    expect(navigate).toHaveBeenCalledWith('/vehicle-stock/veh-1?move=1')
  })

  it('WHEN the role may not move vehicles THEN the action is not allowed', () => {
    expect(moveSite.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(moveSite.isAllowed(accessForRole('SALES'))).toBe(true)
  })
})

describe('AUT-3585: Kaufvertrag without a contract date', () => {
  it.each([
    ['de', errorsDe],
    ['en', errorsEn],
  ])('names the missing field in %s', async (language, errors) => {
    i18n.addResourceBundle(language, 'errors', errors, true, true)
    await i18n.changeLanguage(language)
    const refusal = { status: 422, data: { code: 'KAUFVERTRAG_CONTRACT_DATE_REQUIRED' } }

    expect(getErrorMessage(refusal)).toBe(errors.codes.KAUFVERTRAG_CONTRACT_DATE_REQUIRED)
    await i18n.changeLanguage('de')
  })
})
