import { describe, expect, it } from 'vitest'

import { primaryLocationLabel } from './primary-location-label'

describe('primaryLocationLabel (AUT-2292)', () => {
  it('appends +N for further bins', () => {
    expect(primaryLocationLabel('WH-A01 — Regal A', 1)).toBe('WH-A01 — Regal A +1')
  })
  it('adds nothing for a single bin', () => {
    expect(primaryLocationLabel('WH-A01 — Regal A', 0)).toBe('WH-A01 — Regal A')
    expect(primaryLocationLabel('WH-A01 — Regal A')).toBe('WH-A01 — Regal A')
  })
})
