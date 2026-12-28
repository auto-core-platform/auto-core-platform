import { describe, expect, it } from 'vitest'
import { vehicleStockFilterParams, withUsableVehicleStockFilters } from './vehicle-stock-filters'

const query = (filters: Array<{ field: string; value: string }>) => ({ page: 1, pageSize: 10, filters })

describe('vehicle stock list filters (AUT-3603)', () => {
  it('maps the address filters to the API parameters', () => {
    expect(
      vehicleStockFilterParams(
        query([
          { field: 'brand', value: ' Audi ' },
          { field: 'price_max', value: '15000' },
          { field: 'standing_days_over', value: '90' },
          { field: 'stock_status', value: 'IN_STOCK' },
        ]),
      ),
    ).toEqual({ make: 'Audi', price_max: '15000', standing_days_over: '90' })
  })

  it('drops unusable values of a hand-edited link and keeps other filters', () => {
    const edited = query([
      { field: 'brand', value: '  ' },
      { field: 'price_max', value: 'abc' },
      { field: 'standing_days_over', value: '-3' },
      { field: 'stock_status', value: 'IN_STOCK' },
    ])
    expect(vehicleStockFilterParams(edited)).toEqual({})
    expect(withUsableVehicleStockFilters(edited)?.filters).toEqual([{ field: 'stock_status', value: 'IN_STOCK' }])
  })
})
