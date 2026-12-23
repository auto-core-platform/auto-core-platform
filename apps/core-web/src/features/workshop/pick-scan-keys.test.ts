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
    // Two keys rolled quickly, the rest at typing speed.
    const rolled = [0, 40, 160, 280].reduce<ScanBurst<string> | null>((burst, at) => addScanKey(burst, '1', at, () => 'before'), null)
    expect(isScanBurst(rolled, 400)).toBe(false)
    expect(isScanBurst(type('120', 2), 6)).toBe(false)
    expect(isScanBurst(type('OF-1007', 2), 500)).toBe(false)
    expect(isScanBurst(null, 0)).toBe(false)
  })

  it('keeps a code whole when the scanner stalls inside it or before Enter', () => {
    const ean = '4006381333931'
    // 80 ms instead of 2 ms before the fifth digit and before Enter.
    let at = 0
    let burst: ScanBurst<string> | null = null
    ;[...ean].forEach((key, index) => {
      at += index === 4 ? 80 : 2
      burst = addScanKey(burst, key, at, () => 'before')
    })
    expect(burst).toMatchObject({ code: ean, start: 'before' })
    expect(isScanBurst(burst, at + 80)).toBe(true)
  })

  it('starts a new burst after a pause, so the typed quantity is not part of the code', () => {
    const typed = addScanKey(null, '1', 0, () => 'empty')
    expect(addScanKey(typed, 'W', 300, () => 'one')).toMatchObject({ code: 'W', start: 'one' })
  })
})
