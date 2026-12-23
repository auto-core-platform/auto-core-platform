import { describe, expect, it } from 'vitest'
import { addScanKey, isScanBurst, type ScanBurst } from './pick-scan-keys'

const type = (code: string, gap: number) =>
  [...code].reduce<ScanBurst<string> | null>((burst, key, index) => addScanKey(burst, key, index * gap, () => 'before'), null)

describe('pick scan keys', () => {
  it('takes fast characters followed by Enter as a scan', () => {
    const burst = type('OF-1007', 2)
    expect(burst).toMatchObject({ code: 'OF-1007', start: 'before' })
    expect(isScanBurst(burst, 14)).toBe(true)
  })

  it('does not take manual typing, a short burst or a late Enter as a scan', () => {
    expect(isScanBurst(type('1000', 120), 480)).toBe(false)
    expect(isScanBurst(type('120', 2), 6)).toBe(false)
    expect(isScanBurst(type('OF-1007', 2), 500)).toBe(false)
    expect(isScanBurst(null, 0)).toBe(false)
  })

  it('starts a new burst after a pause, so the typed quantity is not part of the code', () => {
    const typed = addScanKey(null, '1', 0, () => 'empty')
    expect(addScanKey(typed, 'W', 300, () => 'one')).toMatchObject({ code: 'W', start: 'one' })
  })
})
