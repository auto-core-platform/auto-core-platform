import { describe, expect, it } from 'vitest'
import type { InventoryCountProtocol, InventoryCountProtocolLine } from '@/api/inventory-counts'
import de from '../../../../../locales/de/inventory.json'
import { buildInventoryProtocolDocument, inventoryProtocolCsvRows, inventoryProtocolFileName } from './inventory-count-export'

/** Resolves keys against the real German texts, so a missing key fails the test. */
const t = ((key: string, options?: { defaultValue?: string }) => {
  const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], de)
  return typeof text === 'string' ? text : (options?.defaultValue ?? `missing:${key}`)
}) as unknown as Parameters<typeof buildInventoryProtocolDocument>[1]

function line(overrides: Partial<InventoryCountProtocolLine> = {}): InventoryCountProtocolLine {
  return {
    lineId: 'l1', locationCode: 'A-01', sku: 'OIL', itemName: 'Motoröl', unit: 'l',
    expectedQty: '20.000', countedQty: '19.755', difference: '-0.245', unitValue: '4.1234', valueSource: 'AVG',
    stockValue: '81.46', differenceValue: '-1.01', countKind: 'COUNTED', recount: 'NONE',
    countedByName: 'Ben', countedAt: '2026-12-31T09:00:00.000Z',
    ...overrides,
  }
}

function protocol(overrides: Partial<InventoryCountProtocol> = {}): InventoryCountProtocol {
  return {
    countNumber: 'IV-2026-0001', description: 'Jahresinventur', status: 'POSTED', companyName: 'Beispiel GmbH', siteName: 'Zentrale',
    scope: 'WAREHOUSE', rootLocationCode: 'WH1', itemCount: 0, effectiveDate: '2026-12-31',
    openedAt: '2026-12-31T07:00:00.000Z', openedByName: 'Ana', completedAt: '2026-12-31T10:00:00.000Z', completedByName: 'Ben',
    postedAt: '2026-12-31T11:00:00.000Z', postedByName: 'Cleo', counterNames: ['Ana', 'Ben'], valuation: 'FIXED', valuesVisible: true,
    lines: [line()],
    totals: { stockValue: '81.46', surplusValue: '0.00', shortageValue: '-1.01', balanceValue: '-1.01' },
    unvaluedCount: 0, uncountedCount: 0, assumedZeroCount: 0, recountMissingCount: 0, notBookedCount: 0,
    ...overrides,
  }
}

const rowsOf = (data: InventoryCountProtocol) => inventoryProtocolCsvRows(buildInventoryProtocolDocument(data, t))
const flat = (rows: string[][]) => Object.fromEntries(rows.filter((row) => row.length === 2))

describe('inventory protocol (AUT-3164)', () => {
  it('writes the head with number, company, site, scope, effective date, status, steps and persons', () => {
    const head = flat(rowsOf(protocol()))

    expect(head).toMatchObject({
      Nummer: 'IV-2026-0001', Firma: 'Beispiel GmbH', Standort: 'Zentrale', Umfang: 'Lager WH1', Stichtag: '31.12.2026',
      Status: 'Gebucht', 'Gezählt von': 'Ana, Ben',
    })
    expect(head['Eröffnet']).toContain('Ana')
    expect(head['Abgeschlossen']).toContain('31.12.2026')
    expect(head['Gebucht']).toContain('Cleo')
  })

  it('names the posting date of a count posted after its effective date (AUT-4893)', () => {
    expect(flat(rowsOf(protocol({ postingDate: '2026-12-31' })))).toMatchObject({ Buchungsdatum: '31.12.2026' })
    expect(flat(rowsOf(protocol()))).not.toHaveProperty('Buchungsdatum')
  })

  it('writes unit, unit value, stock value, count type and the total stock value', () => {
    const rows = rowsOf(protocol())
    const columns = rows.find((row) => row[0] === 'Lagerplatz')!
    const cells = rows[rows.indexOf(columns) + 1]
    const byColumn = Object.fromEntries(columns.map((column, index) => [column, cells[index]]))

    expect(byColumn).toMatchObject({ Einheit: 'l', Ist: '19,755', 'Stückwert (€)': '4,1234', 'Bestandswert (€)': '81,46', 'Zählart': 'Gezählt' })
    expect(flat(rows)['Gesamtinventurwert (€)']).toBe('81,46')
  })

  it('names an assumed 0 without a counter and a missing recount', () => {
    const rows = rowsOf(protocol({ lines: [line({ countKind: 'ASSUMED_ZERO', recount: 'MISSING', countedByName: null })], assumedZeroCount: 1, recountMissingCount: 1 }))

    expect(rows.find((row) => row.includes('OIL'))).toEqual(expect.arrayContaining(['Als 0 angenommen', 'Fehlt']))
    expect(rows.find((row) => row.includes('OIL'))).not.toContain('Ben')
    expect(flat(rows)).toMatchObject({ 'Als 0 angenommen': '1', 'Nachzählung fehlt': '1' })
  })

  it('marks a line posting left out for a recount (AUT-3152)', () => {
    const rows = rowsOf(protocol({ lines: [line({ recount: 'NOT_BOOKED', difference: null, differenceValue: null })], notBookedCount: 1 }))

    expect(rows.find((row) => row.includes('OIL'))).toContain('Nicht gebucht, Nachzählung')
    expect(flat(rows)['Nicht gebucht']).toBe('1')
  })

  it('has no value columns or value sums without the right to purchase prices', () => {
    const rows = rowsOf(protocol({ valuesVisible: false, totals: null, lines: [line({ unitValue: null, valueSource: null, stockValue: null, differenceValue: null })] }))
    const text = rows.flat().join('|')

    expect(text).not.toContain('(€)')
    expect(flat(rows).Bewertung).toBe('Keine Berechtigung für Werte')
    expect(text).not.toContain('missing:')
  })

  it('keeps head, column row and zero counts for a protocol without lines', () => {
    const document = buildInventoryProtocolDocument(protocol({ lines: [] }), t)

    expect(document.rows).toEqual([])
    expect(document.columns).toContain('Einheit')
    expect(flat(inventoryProtocolCsvRows(document))['Nicht gezählt']).toBe('0')
  })

  it('names the file after number and effective date', () => {
    expect(inventoryProtocolFileName({ countNumber: 'IV-2026-0002', effectiveDate: '2026-12-06' })).toBe('inventur-IV-2026-0002-2026-12-06.csv')
  })
})
