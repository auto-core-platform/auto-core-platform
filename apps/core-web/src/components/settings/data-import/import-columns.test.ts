// @vitest-environment node
import { readFileSync } from 'node:fs'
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

  it('keeps the plain phone heading on the preferred number beside the numbers per kind (AUT-4905)', () => {
    expect(
      suggestColumnMapping(
        ['Telefon Arbeit', 'Handy', 'Telefon privat', 'Mobile phone'],
        'CUSTOMER',
        CUSTOMER_IMPORT_FIELDS,
      ),
    ).toEqual({
      phone: 'Handy',
      phone_mobile: 'Mobile phone',
      phone_home: 'Telefon privat',
      phone_work: 'Telefon Arbeit',
    })
  })

  it('maps every heading and field name of the customer template by itself', () => {
    const source = readFileSync('../core-api/src/import/import.templates.ts', 'utf8')
    const template = source.slice(
      source.indexOf('export const CUSTOMER_TEMPLATE'),
      source.indexOf('export const VEHICLE_TEMPLATE'),
    )
    const fields = [...template.matchAll(/key: '(\w+)',\s*label_de: '([^']+)'/g)].map(
      ([, key, label]) => ({ key, label }),
    )
    const headings = /csv_header:\s*'([^']+)'/.exec(template)?.[1].split(';')

    expect(headings).toEqual(fields.map((field) => field.label))
    expect(
      suggestColumnMapping(fields.map((field) => field.label), 'CUSTOMER', CUSTOMER_IMPORT_FIELDS),
    ).toEqual(Object.fromEntries(fields.map((field) => [field.key, field.label])))
    expect(
      suggestColumnMapping(fields.map((field) => field.key), 'CUSTOMER', CUSTOMER_IMPORT_FIELDS),
    ).toEqual(Object.fromEntries(fields.map((field) => [field.key, field.key])))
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
