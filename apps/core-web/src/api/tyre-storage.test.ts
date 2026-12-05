import { describe, expect, it } from 'vitest'
import { tyreSetSearchParam } from './tyre-storage'

describe('tyreSetSearchParam', () => {
  it.each(['TS-000042', 'ts-42', '  TS-0'])('searches the set number for %s', (term) => {
    expect(tyreSetSearchParam(term)).toBe('search')
  })

  it.each(['W-1130QA', 'WVWZZZ1JZXW000001', 'winter'])('searches vehicle plate or VIN for %s', (term) => {
    expect(tyreSetSearchParam(term)).toBe('vehicleSearch')
  })
})
