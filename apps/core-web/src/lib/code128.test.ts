import { describe, expect, it } from 'vitest'
import { code128Bars } from './code128'

const widthOf = (text: string) => code128Bars(text)!.width

describe('code128Bars (AUT-3144)', () => {
  it('draws start, data, check digit and stop between two quiet zones', () => {
    // 3 symbols of 11 modules (start, "A", check) + stop of 13 modules + 2 × 10 quiet modules.
    expect(widthOf('A')).toBe(66)
    expect(code128Bars('A')!.bars[0]).toEqual([10, 2])
    // Start B (211214), "A" (111323), check 34 (131123), stop (2331112): three bars each, four in the stop.
    expect(code128Bars('A')!.bars).toHaveLength(13)
  })

  it('grows by one symbol per character', () => {
    expect(widthOf('AB-100') - widthOf('AB-10')).toBe(11)
  })

  it.each(['', 'Ölfilter', 'a\tb'])('returns null for the text %j it cannot encode', (text) => {
    expect(code128Bars(text)).toBeNull()
  })
})
