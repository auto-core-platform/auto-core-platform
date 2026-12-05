import { describe, expect, it } from 'vitest'
import { deriveAxleModes, editTargets, lowestTread, treadWarning, type WheelValues } from './tyre-axle-model'

function wheel(position: WheelValues['position'], overrides: Partial<WheelValues> = {}): WheelValues {
  return { position, construction: 'RADIAL', winterMarking: 'NONE', brand: 'A', model: 'M', size: '205/55 R16', dot: '1220', ...overrides }
}
const set = (overrides: Partial<Record<WheelValues['position'], Partial<WheelValues>>> = {}) =>
  (['FL', 'FR', 'RL', 'RR'] as const).map((position) => wheel(position, overrides[position]))

describe('deriveAxleModes', () => {
  it('is all off for identical wheels', () => {
    expect(deriveAxleModes(set())).toEqual({ frontPerWheel: false, rearPerWheel: false, rearSeparate: false })
  })
  it('opens Rad einzeln on the front when FL and FR differ', () => {
    expect(deriveAxleModes(set({ FR: { dot: '1822' } }))).toEqual({ frontPerWheel: true, rearPerWheel: false, rearSeparate: false })
  })
  it('marks the rear abweichend for staggered sizes', () => {
    expect(deriveAxleModes(set({ RL: { size: '225/45 R17' }, RR: { size: '225/45 R17' } })))
      .toEqual({ frontPerWheel: false, rearPerWheel: false, rearSeparate: true })
  })
  it('opens Rad einzeln on the rear when RL and RR differ', () => {
    expect(deriveAxleModes(set({ RR: { dot: '0123' } }))).toMatchObject({ rearPerWheel: true, rearSeparate: true })
  })
})

describe('editTargets', () => {
  it('writes the front to the rear while the rear follows', () => {
    expect(editTargets([0, 1], true)).toEqual([0, 1, 2, 3])
    expect(editTargets([0], true)).toEqual([0, 2, 3])
    expect(editTargets([1], true)).toEqual([1])
  })
  it('keeps edits on their own axle otherwise', () => {
    expect(editTargets([0, 1], false)).toEqual([0, 1])
    expect(editTargets([2, 3], true)).toEqual([2, 3])
  })
})

describe('treadWarning', () => {
  it('uses the lowest of the entered points', () => {
    expect(lowestTread([5, 3.5, undefined])).toBe(3.5)
    expect(lowestTread([undefined, undefined])).toBeNull()
    expect(treadWarning(3.5, 'WINTER')).toBe('winter')
    expect(treadWarning(3.5, 'SUMMER')).toBeNull()
    expect(treadWarning(1.5, 'SUMMER')).toBe('belowLegal')
    expect(treadWarning(12.5, 'SUMMER')).toBe('tooHigh')
    expect(treadWarning(null, 'WINTER')).toBeNull()
    expect(treadWarning(4, 'WINTER')).toBeNull()
  })
})
