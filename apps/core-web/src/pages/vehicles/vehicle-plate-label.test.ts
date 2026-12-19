import { describe, expect, it } from 'vitest'
import { vehiclePlateLabel } from './vehicle-plate-label'

const NONE = 'ohne Kennzeichen'

describe('vehiclePlateLabel', () => {
  it('shows the plate when there is one', () => {
    expect(vehiclePlateLabel('W-QA24A', 'WVWZZZ1KZAW000002', NONE)).toBe('W-QA24A')
  })

  it('shows "no plate" and the last 6 VIN characters without a plate', () => {
    expect(vehiclePlateLabel('', 'WVWZZZ1KZAW000002', NONE)).toBe('ohne Kennzeichen · …000002')
  })

  it('shows only "no plate" without plate and VIN, never a dash', () => {
    expect(vehiclePlateLabel('  ', '', NONE)).toBe(NONE)
    expect(vehiclePlateLabel('', '', NONE)).not.toContain('—')
  })
})
