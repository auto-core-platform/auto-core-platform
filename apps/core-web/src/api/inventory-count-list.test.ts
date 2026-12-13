import { describe, expect, it } from 'vitest'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { inventoryCountFilters, inventoryCountStatusFilter } from './inventory-count-list'

const query = (overrides: Partial<DataTableQueryParams> = {}): DataTableQueryParams => ({ page: 1, pageSize: 25, filters: [], ...overrides })

describe('inventory count list filters (AUT-2135)', () => {
  it('WHEN no filter is set THEN no server filter is sent', () => {
    expect(inventoryCountFilters(query())).toEqual({ search: undefined, status: undefined, effectiveFrom: undefined, effectiveTo: undefined })
  })

  it('WHEN search, status and a Stichtag range are in the URL state THEN they become server filters', () => {
    expect(
      inventoryCountFilters(
        query({
          search: ' IV-2025 ',
          filters: [
            { field: 'status', value: 'COMPLETED' },
            { field: 'effectiveDate', value: '2025-01-01,2025-12-31' },
          ],
        }),
      ),
    ).toEqual({ search: 'IV-2025', status: 'COMPLETED', effectiveFrom: '2025-01-01', effectiveTo: '2025-12-31' })
  })

  it('WHEN only the start of the range is set THEN the end stays open', () => {
    expect(inventoryCountFilters(query({ filters: [{ field: 'effectiveDate', value: '2025-01-01,' }] }))).toMatchObject({ effectiveFrom: '2025-01-01', effectiveTo: undefined })
  })

  it('WHEN the status in the URL is unknown THEN it is ignored', () => {
    expect(inventoryCountStatusFilter(query({ filters: [{ field: 'status', value: 'BOGUS' }] }))).toBeUndefined()
  })
})
