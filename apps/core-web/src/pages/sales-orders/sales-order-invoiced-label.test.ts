import { describe, expect, it } from 'vitest'
import enumsDe from '../../../../../locales/de/enums.json' with { type: 'json' }
import enumsEn from '../../../../../locales/en/enums.json' with { type: 'json' }

describe('AUT-1635 INVOICED label consistency', () => {
  it('WHEN an order is invoiced THEN the German badge, its only marker, says "Verrechnet"', () => {
    expect(enumsDe.status.INVOICED).toBe('Verrechnet')
  })

  it('WHEN an order is invoiced THEN the English badge says "Invoiced"', () => {
    expect(enumsEn.status.INVOICED).toBe('Invoiced')
  })
})
