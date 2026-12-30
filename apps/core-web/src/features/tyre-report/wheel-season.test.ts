import { describe, expect, it } from 'vitest'
import { confirmsSeasonMismatch } from './wheel-season'

describe('confirmsSeasonMismatch (AUT-4181)', () => {
  it('flags a body only when a wheel other than the spare differs', () => {
    expect(confirmsSeasonMismatch([{ position: 'RL', season: 'SUMMER' }], 'WINTER')).toBe(true)
    expect(confirmsSeasonMismatch([{ position: 'SPARE', season: 'SUMMER' }], 'WINTER')).toBeUndefined()
    expect(confirmsSeasonMismatch(undefined, 'WINTER')).toBeUndefined()
  })
})
