import { describe, expect, it } from 'vitest'
import { kpiTargetStatus } from './workshop-kpi-target-status'

describe('kpiTargetStatus', () => {
  it('is met at and above the target', () => {
    expect(kpiTargetStatus('85.00', '85.00')).toEqual({ state: 'met', diff: 0 })
    expect(kpiTargetStatus('90', '85')?.state).toBe('met')
  })

  it('is near from 90 % of the target up to the target', () => {
    expect(kpiTargetStatus('76.5', '85')).toMatchObject({ state: 'near' })
    expect(kpiTargetStatus('84.99', '85')?.state).toBe('near')
  })

  it('is below under 90 % of the target and reports the deviation', () => {
    const status = kpiTargetStatus('44.12', '85')
    expect(status?.state).toBe('below')
    expect(status?.diff).toBeCloseTo(-40.88, 2)
  })

  it('has no status without a value or a target', () => {
    expect(kpiTargetStatus(null, '85')).toBeNull()
    expect(kpiTargetStatus('50', null)).toBeNull()
    expect(kpiTargetStatus('50', undefined)).toBeNull()
    expect(kpiTargetStatus('abc', '85')).toBeNull()
  })
})
