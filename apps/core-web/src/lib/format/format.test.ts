import { describe, expect, it } from 'vitest'
import { formatCurrency, formatDate, formatInvoiceNumber, formatIsoDateOnly, formatIsoMonth, formatNumber, formatQuantity, formatQuantityInput, formatQuantityLocalized, formatSlotRange, formatTaxRatePercent } from '@/lib/format'
import { zonedWallClockToUtc } from '@/lib/format/timezone'

describe('lib/format (de-AT)', () => {
  it.each([
    ['1000.000', '1000'],
    ['0.250', '0,25'],
  ] as const)('AUT-1338: formatQuantityInput(%j) has no grouping -> %s', (input, expected) => {
    expect(formatQuantityInput(input)).toBe(expected)
  })

  it.each([
    ['1.000', '1'],
    ['0.250', '0,25'],
    ['0.750', '0,75'],
    ['530.5100000000', '530,51'],
    ['17.5', '17,5'],
    [null, '—'],
  ] as const)('AUT-1338: formatQuantity(%j) -> %s', (input, expected) => {
    expect(formatQuantity(input)).toBe(expected)
  })

  it.each([
    [{ invoice_number: null, draft_number: 'RE-D-1042' }, 'RE-D-1042'],
    [{ invoice_number: 'RE-2026-0001', draft_number: 'RE-D-1042' }, 'RE-2026-0001'],
    [undefined, '—'],
  ] as const)('chooses the persisted invoice display number for %j', (invoice, expected) => {
    expect(formatInvoiceNumber(invoice)).toBe(expected)
  })

  it('formats numbers with Austrian grouping', () => {
    expect(formatNumber(1234.5, { minimumFractionDigits: 1, maximumFractionDigits: 1 })).toBe('1.234,5')
  })

  it('formats EUR currency with custom fraction digits', () => {
    expect(formatCurrency('1.2345', 'EUR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })).toMatch(/€\s1,2345/)
  })

  it('formats EUR currency', () => {
    expect(formatCurrency(1234.5)).toMatch(/1\.234,50/)
    expect(formatCurrency(1234.5)).toMatch(/€|EUR/)
  })

  it('formats ISO calendar dates as DD.MM.YYYY in Vienna', () => {
    expect(formatDate('2026-10-16T12:00:00.000Z')).toBe('16.10.2026')
  })

  it('formats date-only ISO strings without timezone day shift', () => {
    expect(formatIsoDateOnly('2026-08-24')).toBe('24.08.2026')
  })
})

describe('formatIsoMonth', () => {
  it('prints YYYY-MM as MM/YYYY', () => {
    expect(formatIsoMonth('2026-08')).toBe('08/2026')
    expect(formatIsoMonth(null)).toBe('—')
  })
})

describe('lib/format timezone (Europe/Vienna)', () => {
  it('converts spring-forward wall clock across the DST gap', () => {
    const instant = zonedWallClockToUtc('Europe/Vienna', 2026, 3, 29, 1, 30)
    expect(instant.toISOString()).toBe('2026-03-29T00:30:00.000Z')
  })
})

describe('formatSlotRange (AUT-1893)', () => {
  it.each([
    ['same day', '2026-12-07T07:00:00Z', '2026-12-07T09:00:00Z', /^Mo\.?, 07\.12\., 08:00–10:00$/],
    ['two days', '2026-12-07T07:00:00Z', '2026-12-08T09:00:00Z', /^Mo\.?, 07\.12\., 08:00 – Di\.?, 08\.12\., 10:00$/],
    ['across Vienna midnight', '2026-12-07T22:30:00Z', '2026-12-07T23:30:00Z', /^Mo\.?, 07\.12\., 23:30 – Di\.?, 08\.12\., 00:30$/],
  ])('%s names the date once or per day', (_name, start, end, expected) => {
    expect(formatSlotRange(start, end)).toMatch(expected)
  })

  it('returns the placeholder without a start or end', () => {
    expect(formatSlotRange(null, '2026-12-07T09:00:00Z')).toBe(formatSlotRange('x', undefined))
  })
})

describe('formatTaxRatePercent', () => {
  it.each([
    [20.5, 'de', '20,5 %'],
    [20, 'de', '20 %'],
    [0, 'de', '0 %'],
    ['13.00', 'de', '13 %'],
    [12.001, 'de', '12,001 %'],
    [20.5, 'en', '20.5%'],
    [20, 'en', '20%'],
    [0, 'en', '0%'],
    [12.001, 'en', '12.001%'],
    ['abc', 'de', 'abc'],
  ])('%s (%s) -> %s', (rate, language, expected) => {
    expect(formatTaxRatePercent(rate, language)).toBe(expected)
  })
})

describe('formatQuantityLocalized (AUT-2321)', () => {
  it('DE comma, EN point, whole numbers without decimals', () => {
    expect(formatQuantityLocalized('4.500', 'de')).toBe('4,5')
    expect(formatQuantityLocalized(4.5, 'en')).toBe('4.5')
    expect(formatQuantityLocalized(2, 'en')).toBe('2')
    expect(formatQuantityLocalized(2, 'de')).toBe('2')
    expect(formatQuantityLocalized(1000, 'en')).toBe('1,000')
  })
})
