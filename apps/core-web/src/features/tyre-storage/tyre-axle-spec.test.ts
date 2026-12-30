import { describe, expect, it } from 'vitest'
import i18n from 'i18next'
import { registerGermanUiForTests } from '@/test/german-ui'
import { axleSpecLine, formatAxleValue } from './tyre-axle-spec'

registerGermanUiForTests()

const t = () => i18n.getFixedT(null, 'inventory')

describe('tyre axle spec (AUT-4181)', () => {
  it('names both axles with brand and size where they differ', () => {
    expect(axleSpecLine({ brand: 'Conti · Michelin', dimension: '205/55 R16 · 225/50 R17' }, t()))
      .toBe('VA Conti 205/55 R16 · HA Michelin 225/50 R17')
    expect(axleSpecLine({ brand: 'Conti', dimension: '205/55 R16 · 225/50 R17' }, t()))
      .toBe('VA Conti 205/55 R16 · HA Conti 225/50 R17')
    expect(formatAxleValue('205/55 R16 · 225/50 R17', t())).toBe('VA 205/55 R16 · HA 225/50 R17')
  })

  it('adds nothing when both axles are the same or nothing is stored', () => {
    expect(axleSpecLine({ brand: 'Conti', dimension: '205/55 R16' }, t())).toBeNull()
    expect(axleSpecLine({ brand: null, dimension: null }, t())).toBeNull()
    expect(formatAxleValue('205/55 R16', t())).toBe('205/55 R16')
    expect(formatAxleValue(null, t())).toBe('')
  })
})
