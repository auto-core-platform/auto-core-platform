import { describe, expect, it } from 'vitest'
import enumsDe from '../../../../../locales/de/enums.json' with { type: 'json' }
import enumsEn from '../../../../../locales/en/enums.json' with { type: 'json' }
import salesEn from '../../../../../locales/en/sales.json' with { type: 'json' }
import { deSales } from '@/test/de-sales'

describe('AUT-1635 INVOICED label consistency', () => {
  it('WHEN the German status badge and the detail marker are compared THEN both use the same word', () => {
    expect(enumsDe.status.INVOICED).toBe(deSales.orders.detail.invoiced)
    expect(enumsDe.status.INVOICED).toBe('Verrechnet')
  })

  it('WHEN the English status badge and the detail marker are compared THEN both use the same word', () => {
    expect(enumsEn.status.INVOICED).toBe(salesEn.orders.detail.invoiced)
  })
})
