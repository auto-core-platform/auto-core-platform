import { describe, expect, it } from 'vitest'
import { matrixMetricValue } from './workshop-kpi-matrix'

describe('matrixMetricValue (AUT-2592)', () => {
  it('WHEN a week cell has 0,03 h clocked and 3,4 h sold THEN Leistungsgrad is null, not 11.333 %', () => {
    expect(matrixMetricValue({ available: 40, clocked: 0.03, productive: 0.03, sold: 3.4 }, 'productivity')).toBeNull()
    expect(matrixMetricValue({ available: 40, clocked: 0.99, productive: 0.99, sold: 3.4 }, 'productivity')).toBeNull()
  })

  it('WHEN exactly 1 h is clocked THEN Leistungsgrad is calculated', () => {
    expect(matrixMetricValue({ available: 40, clocked: 1, productive: 1, sold: 0.5 }, 'productivity')).toBe('50.00')
  })

  it('keeps Auslastung and sold hours unaffected by the threshold', () => {
    expect(matrixMetricValue({ available: 40, clocked: 0.4, productive: 0.4, sold: 3.4 }, 'utilisation')).toBe('1.00')
    expect(matrixMetricValue({ available: 40, clocked: 0.03, productive: 0.03, sold: 3.4 }, 'sold')).toBe('3.40')
  })
})
