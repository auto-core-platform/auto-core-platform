import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { accessForRole } from '@/access/test-access'
import type { Vehicle } from '@/api/types'
import { createCustomerRowActions } from './customer-row-actions'
import { createCustomerPageActions, createVehicleInspectionActions, createVehiclePageActions, customerServiceVehicleChoices } from './customer-vehicle-page-actions'
import { executeEntityAction, filterEntityActions, resolveEntityActionChildren } from './entity-action'
import { registerGermanUiForTests } from '@/test/german-ui'
import { i18n } from '@/lib/i18n/init-i18n'
import { filterPaletteContextActions, mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import baseline from './registry-parity.baseline.json'

const customerT = ((key: string) => key) as TFunction<'customers'>
const vehicleT = ((key: string) => key) as TFunction<'vehicles'>
const record = { id: 'record-1' }

registerGermanUiForTests()

describe('customer and vehicle action parity', () => {
  it('has no grandfathered buttons on customer or vehicle pages', () => {
    expect(baseline.filter((entry) => /^pages\/(customers|vehicles)\//.test(entry))).toEqual([])
  })

  it('keeps list paging when opening the create vehicle dialog from the list', () => {
    const navigate = vi.fn()
    executeEntityAction(createVehiclePageActions(vehicleT).create, record, {
      navigate,
      location: { pathname: '/vehicles', search: '?page=2' },
    })
    expect(navigate).toHaveBeenCalledWith('/vehicles?page=2&action=vehicle.create', { replace: true })
  })

  it('opens the existing consent tab and targets the requested dialog', () => {
    const navigate = vi.fn()
    executeEntityAction(createCustomerPageActions(customerT).revoke, record, { navigate })
    expect(navigate).toHaveBeenCalledWith('/customers/record-1?tab=consent&action=customer.revokeConsent', { replace: false })
  })

  it('keeps the page button short but offers a verb label and search terms to the palette', () => {
    const { addVehicle } = createCustomerPageActions(customerT)
    expect(addVehicle.label).toBe('detail.addVehicle')
    expect(addVehicle.paletteLabel).toBe('detail.addVehiclePalette')
    expect(addVehicle.searchKeywords).toBe('detail.addVehicleKeywords')
  })

  it('maps the palette label and keywords for the customer add vehicle action', () => {
    const [item] = mapRegistryActionsToPalette([createCustomerPageActions(customerT).addVehicle], accessForRole('SALES'), record, { navigate: vi.fn() }, () => 'desc')
    expect(item).toMatchObject({ label: 'detail.addVehiclePalette', keywords: 'detail.addVehicleKeywords' })
    expect(filterPaletteContextActions([{ ...item, label: 'Fahrzeug anlegen', keywords: 'anlegen neu neues' }], 'neues Fahrzeug')).toHaveLength(1)
    expect(filterPaletteContextActions([{ ...item, label: 'Fahrzeug anlegen', keywords: 'anlegen neu neues' }], 'Rechnung')).toHaveLength(0)
  })

  it.each([
    ['OWNER', 2],
    ['ADMIN', 2],
    ['SALES', 2],
    ['TECH', 0],
    ['ACCOUNTING', 0],
    ['DEMO', 0],
  ] as const)(
    'matches consent and vehicle party write availability for %s',
    (role, expected) => {
      const actions = [createCustomerPageActions(customerT).grant, createVehiclePageActions(vehicleT).addParty]
      expect(filterEntityActions(actions, accessForRole(role), record)).toHaveLength(expected)
    },
  )

  it.each([
    ['OWNER', ['customer.startService', 'customer.newSalesOrder', 'customer.newEstimate']],
    ['ADMIN', ['customer.startService', 'customer.newSalesOrder', 'customer.newEstimate']],
    ['SALES', ['customer.startService', 'customer.newSalesOrder', 'customer.newEstimate']],
    ['TECH', []],
    ['ACCOUNTING', []],
    ['DEMO', ['customer.startService']],
  ] as const)('AUT-2482 keeps the customer header actions and their gating for %s', (role, expected) => {
    const { startService, salesOrder, newEstimate } = createCustomerPageActions(customerT)
    expect(filterEntityActions([startService, salesOrder, newEstimate], accessForRole(role), record).map((action) => action.id)).toEqual(expected)
  })

  it.each([
    ['OWNER', ['customer.create', 'customer.delete']],
    ['ADMIN', ['customer.create', 'customer.delete']],
    ['SALES', ['customer.create', 'customer.delete']],
    ['DEMO', ['customer.create']],
    ['TECH', []],
    ['ACCOUNTING', []],
  ] as const)('AUT-2826 gates create and delete on the backend permission for %s', (role, expected) => {
    const { create } = createCustomerPageActions(customerT)
    const remove = createCustomerRowActions(customerT).find((action) => action.id === 'customer.delete')!
    const access = accessForRole(role)
    expect([create, remove].filter((action) => action.isAllowed(access)).map((action) => action.id)).toEqual(expected)
  })

  it('opens the vehicle tab and targets the add vehicle dialog', () => {
    const navigate = vi.fn()
    executeEntityAction(createCustomerPageActions(customerT).addVehicle, record, { navigate })
    expect(navigate).toHaveBeenCalledWith('/customers/record-1?tab=vehicles&action=customer.addVehicle', { replace: false })
  })

  it.each([
    ['OWNER', 1],
    ['ADMIN', 1],
    ['SALES', 1],
    ['TECH', 0],
    ['ACCOUNTING', 0],
    ['DEMO', 1],
  ] as const)('gates customer.addVehicle by vehicle.create for %s', (role, expected) => {
    expect(filterEntityActions([createCustomerPageActions(customerT).addVehicle], accessForRole(role), record)).toHaveLength(expected)
  })

  it.each([
    ['OWNER', 5],
    ['ADMIN', 5],
    ['SALES', 5],
    ['DEMO', 5],
    ['TECH', 0],
    ['ACCOUNTING', 0],
  ] as const)('offers %s the vehicle create, edit, service and holder actions: %i', (role, expected) => {
    const { create, edit, startService, changeCustomer, back } = createVehiclePageActions(vehicleT)
    expect(filterEntityActions([create, edit, startService, changeCustomer, back], accessForRole(role), record)).toHaveLength(expected)
  })

  it('opens the service form for the vehicle chosen from the palette', () => {
    const navigate = vi.fn()
    const vehicles: Vehicle[] = [
      { id: 'vehicle-1', year: 2020, make: 'Audi', model: 'A4' },
      { id: 'vehicle-2', year: 2021, make: 'VW', model: 'Golf' },
    ]
    const context = { navigate }
    const choices = resolveEntityActionChildren(customerServiceVehicleChoices(vehicles), record, context)
    const golf = choices?.find((choice) => choice.label === '2021 VW Golf')
    golf?.run?.(record, context)
    expect(navigate).toHaveBeenCalledWith('/customers/record-1?action=customer.startService.vehicle2', { replace: false })
  })

  it.each([
    [{ id: 'order-1' }, 'vehicle.openInspectionOrder'],
    [null, 'vehicle.createInspectionOrder'],
  ] as const)('offers the inspection order action that matches the loaded order (%j)', (openOrder, id) => {
    const { openOrder: open, createOrder } = createVehicleInspectionActions(vehicleT)
    expect(filterEntityActions([open, createOrder], accessForRole('ADMIN'), { ...record, openOrder }).map((action) => action.id)).toEqual([id])
  })

  it('AUT-1818 labels the Strg+K sticker action as a verb', () => {
    const { record: recordAction } = createVehicleInspectionActions(i18n.getFixedT('de', 'vehicles'))
    expect(recordAction.label).toBe('Neue Plakette eintragen')
  })
})
