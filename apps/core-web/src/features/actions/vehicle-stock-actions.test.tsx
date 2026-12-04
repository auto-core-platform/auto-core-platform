import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildPaletteContextSection } from '@/components/global-search/build-palette-context-section'
import type { PaletteContextTranslations } from '@/components/global-search/use-palette-context-translations'
import { registerGermanUiForTests } from '@/test/german-ui'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import { executeEntityAction, filterEntityActions } from './entity-action'
import baseline from './registry-parity.baseline.json'
import {
  createVehiclePurchaseActions,
  createVehicleSaleActions,
  createVehicleStockDeleteDraftAction,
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
    }
    const runContexts = {
      workshop: {} as never,
      customer: {} as never,
      vehicle: {} as never,
      estimate: {} as never,
      tyreSet: {} as never,
      creditNote: {} as never,
      salesOrder: {} as never,
      vehicleStock: { navigate: vi.fn(), startPrep: vi.fn() },
    }

    const inStockSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      'ADMIN',
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'IN_STOCK' } as never },
      translations,
      runContexts,
    )
    expect(inStockSection?.items.map((item) => item.id)).toEqual([
      'vehicleStock.listing',
      'vehicleStock.stockPrep',
      'vehicleStock.sell',
    ])

    const reservedSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      'SALES',
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'RESERVED' } as never },
      translations,
      runContexts,
    )
    expect(reservedSection?.items.map((item) => item.id)).toEqual([
      'vehicleStock.listing',
      'vehicleStock.stockPrep',
      'vehicleStock.sell',
    ])

    const soldSection = buildPaletteContextSection(
      { entity: 'vehicle_stock', id: 'veh-1' },
      'ADMIN',
      '',
      { vehicleStock: { id: 'veh-1', year: 2021, make: 'Audi', model: 'A4', stock_status: 'SOLD' } as never },
      translations,
      runContexts,
    )
    expect(soldSection?.items.map((item) => item.id)).toEqual(['vehicleStock.listing'])
  })

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['TECH', false],
    ['', false],
  ] as const)('gates vehicle stock, purchase, and sale actions for %s (allowed: %s)', (role, allowed) => {
    const listActions = Object.values(createVehicleStockListActions(vehicleStockT))
    const detailActions = Object.values(createVehicleStockDetailActions(vehicleStockT))
    const purchaseActions = Object.values(createVehiclePurchaseActions(vehicleStockT))
    const saleActions = Object.values(createVehicleSaleActions(vehicleStockT))

    expect(filterEntityActions(listActions, role, {}).length > 0).toBe(allowed)
    expect(
      filterEntityActions(detailActions, role, {
        id: 'veh-1',
        year: 2021,
        make: 'Audi',
        model: 'A4',
        mileage: 1000,
        stock_status: 'IN_STOCK',
      }).length > 0,
    ).toBe(allowed)
    expect(
      filterEntityActions(purchaseActions, role, { id: 'pur-1', isDraft: true }).length > 0,
    ).toBe(allowed)
    expect(
      filterEntityActions(saleActions, role, {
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
