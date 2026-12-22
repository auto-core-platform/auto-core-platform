// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  filledImportColumns,
  importColumnKeys,
  reusedImportColumns,
  skippedImportColumns,
} from './import-columns'
import { CUSTOMER_IMPORT_FIELDS, getImportFieldsForEntity } from './import-field-labels'
import { suggestColumnMapping } from './import-mapping-suggest'

describe('import columns', () => {
  it('appends the position to repeated headings only', () => {
    expect(importColumnKeys(['Kdnr', 'Telefon', 'Telefon'])).toEqual([
      'Kdnr',
      'Telefon (Spalte 2)',
      'Telefon (Spalte 3)',
    ])
  })

  it('counts only columns with a value in some row, without the columns of an error report', () => {
    expect(filledImportColumns(['A', 'B', 'C'], [['1', ' '], ['', '', 'x']])).toEqual(['A', 'C'])
    expect(
      filledImportColumns(
        ['row_no', 'Zuname', 'error_field', 'error_message', 'error_code'],
        [['1', 'Demo', 'f', 'm', 'c']],
      ),
    ).toEqual(['Zuname'])
  })

  it('lists the columns no field reads, custom field mappings included', () => {
    expect(
      skippedImportColumns(['A', 'B', 'C'], { external_id: 'A', 'custom_fields.note': 'B' }),
    ).toEqual(['C'])
    expect(skippedImportColumns(['A'], { external_id: 'A' })).toEqual([])
  })

  it('finds the columns that two fields read', () => {
    expect([
      ...reusedImportColumns({ first_name: 'Vorname', last_name: 'Vorname', email: 'Mail' }),
    ]).toEqual(['Vorname'])
  })

  it('recognizes the usual headings of a legacy customer export', () => {
    expect(
      suggestColumnMapping(
        ['Kdnr', 'Art', 'Vorname', 'Zuname', 'Mailadresse', 'Handy'],
        'CUSTOMER',
        CUSTOMER_IMPORT_FIELDS,
      ),
    ).toEqual({
      external_id: 'Kdnr',
      type: 'Art',
      first_name: 'Vorname',
      last_name: 'Zuname',
      email: 'Mailadresse',
      phone: 'Handy',
    })
    expect(
      suggestColumnMapping(['KundenNr', 'Familienname', 'Mail'], 'CUSTOMER', CUSTOMER_IMPORT_FIELDS),
    ).toEqual({ external_id: 'KundenNr', last_name: 'Familienname', email: 'Mail' })
  })

  it('keeps the aliases per entity and matches a repeated heading', () => {
    expect(
      suggestColumnMapping(['Kdnr'], 'VEHICLE', getImportFieldsForEntity('VEHICLE')),
    ).toEqual({ owner_customer_external_id: 'Kdnr' })
    expect(
      suggestColumnMapping(importColumnKeys(['Telefon', 'Telefon']), 'CUSTOMER', CUSTOMER_IMPORT_FIELDS),
    ).toEqual({ phone: 'Telefon (Spalte 1)' })
  })
})
