// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  UnknownImportEntityTypeError,
  toImportEntityTypeUi,
  wizardImportEntityTypes,
} from '@/lib/i18n/enum-registry'
import { readImportEntityTypeRegistry } from '@/test/import-entity-type-registry'

import { getImportFieldsForEntity } from './import-field-labels'

const registry = readImportEntityTypeRegistry()
const wizardEntries = registry.filter((entry) => entry.wizard)
const apiOnlyEntries = registry.filter((entry) => !entry.wizard)

describe('import entity types from the core-api registry', () => {
  it('offers the wizard types in registry order with VENDOR before PART', () => {
    const types = wizardImportEntityTypes(registry)
    expect(types).toEqual([
      'CUSTOMER',
      'VEHICLE',
      'SUPPLIER_PRICE_LIST',
      'LABOR_OPERATION',
      'VENDOR',
      'PART',
      'PART_SITE_SETTING',
      'PART_SITE_HISTORY',
      'PART_SITE_MONTHLY_QUANTITY',
      'STOCK_OPENING_BALANCE',
      'VEHICLE_STOCK_OPENING',
      'VEHICLE_STOCK_OPENING_COST',
      'TYRE_SET',
      'LEGACY_OPEN_ITEM',
    ])
    expect(types.indexOf('VENDOR')).toBeLessThan(types.indexOf('PART'))
  })

  it.each(wizardEntries)('defines the required template fields of $entity_type', (entry) => {
    const fields = getImportFieldsForEntity(toImportEntityTypeUi(entry.entity_type))

    expect(
      fields
        .filter((field) => field.required)
        .map((field) => field.key)
        .sort(),
    ).toEqual([...entry.required_fields].sort())
  })

  it.each(apiOnlyEntries)('rejects the API-only type $entity_type with a typed error', (entry) => {
    expect(() => toImportEntityTypeUi(entry.entity_type)).toThrow(UnknownImportEntityTypeError)
  })

  it('keeps the API-only types out of the wizard', () => {
    expect(apiOnlyEntries.map((entry) => entry.entity_type).sort()).toEqual([
      'LABOR_PACKAGE',
      'LABOR_PRICE_GROUP',
      'LABOR_STANDARD_TIME',
      'LEGACY_INVOICE',
      'LEGACY_SERVICE_ORDER',
      'OPEN_WORKSHOP_ORDER',
      'VEHICLE_DUE_DATE',
      'VEHICLE_NOTICE',
      'VEHICLE_PARTY',
    ])
  })

  it('fails loudly when the registry opens the wizard for a type without field definitions', () => {
    expect(() =>
      wizardImportEntityTypes([
        { entity_type: 'VEHICLE_PARTY', wizard: true, required_fields: ['external_id'] },
      ]),
    ).toThrow(UnknownImportEntityTypeError)
  })
})
