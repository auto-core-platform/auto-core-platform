import { describe, expect, it } from 'vitest'
import { ariaSortFor, formatReportSort, nextReportSort, parseReportSort } from './vehicle-stock-report-sort'

describe('vehicle stock report sort', () => {
  it('reads only fields of the active tab', () => {
    expect(parseReportSort('cost_basis:desc', 'age')).toEqual({ field: 'cost_basis', direction: 'desc' })
    expect(parseReportSort('cost_basis:desc', 'margin')).toBeUndefined()
    expect(parseReportSort('gross_margin_eur:asc', 'margin')).toEqual({ field: 'gross_margin_eur', direction: 'asc' })
    expect(parseReportSort('cost_basis:up', 'age')).toBeUndefined()
    expect(parseReportSort(null, 'age')).toBeUndefined()
  })

  it('cycles highest first, lowest first, default', () => {
    const first = nextReportSort(undefined, 'cost_basis')
    expect(first).toEqual({ field: 'cost_basis', direction: 'desc' })
    const second = nextReportSort(first, 'cost_basis')
    expect(second).toEqual({ field: 'cost_basis', direction: 'asc' })
    expect(nextReportSort(second, 'cost_basis')).toBeUndefined()
    expect(nextReportSort(second, 'days_in_stock')).toEqual({ field: 'days_in_stock', direction: 'desc' })
  })

  it('formats the URL value and the aria-sort state', () => {
    expect(formatReportSort({ field: 'cost_basis', direction: 'asc' })).toBe('cost_basis:asc')
    expect(formatReportSort(undefined)).toBeUndefined()
    expect(ariaSortFor({ field: 'cost_basis', direction: 'asc' }, 'cost_basis')).toBe('ascending')
    expect(ariaSortFor({ field: 'cost_basis', direction: 'desc' }, 'cost_basis')).toBe('descending')
    expect(ariaSortFor(undefined, 'cost_basis')).toBe('none')
  })
})
