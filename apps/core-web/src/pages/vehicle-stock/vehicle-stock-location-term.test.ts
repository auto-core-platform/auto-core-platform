import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import de from '../../../../../locales/de/vehicleStock.json'
import en from '../../../../../locales/en/vehicleStock.json'
import { serializeStockAgeCsv } from './VehicleStockReportsPage'
import type { VehicleStockAgeReportRow } from '@/api/vehicle-stock'

type Bundle = Record<string, unknown>

function translator(bundle: Bundle): TFunction<'vehicleStock'> {
  const lookup = (key: string): string =>
    String(key.split('.').reduce<unknown>((node, part) => (node as Bundle)[part], bundle))
  return lookup as unknown as TFunction<'vehicleStock'>
}

const cases = [
  { lang: 'de', bundle: de as Bundle, term: 'Stellplatz', forbidden: ['Standort'] },
  { lang: 'en', bundle: en as Bundle, term: 'Parking spot', forbidden: ['Location', 'Site'] },
]

describe('AUT-1731 parking-spot term', () => {
  it.each(cases)('CSV header names the parking spot ($lang)', ({ bundle, term, forbidden }) => {
    const csv = serializeStockAgeCsv([] as VehicleStockAgeReportRow[], translator(bundle), '2026-12-31')
    const header = csv.split('\n')[0]
    expect(header).toContain(term)
    for (const word of forbidden) expect(header).not.toContain(word)
  })

  it.each(cases)('report table, stock list and vehicle detail use the same term ($lang)', ({ bundle, term }) => {
    const t = translator(bundle)
    expect(t('reports.ageTable.location')).toBe(term)
    expect(t('reports.csvAge.location')).toBe(term)
    expect(t('stockList.columns.location')).toBe(term)
    expect(t('stockDetail.location')).toBe(term)
  })
})
