import { describe, expect, it } from 'vitest'
import { extendEndByMinutes } from './planner-extend'

describe('extendEndByMinutes', () => {
  it('extends the end by minutes', () => {
    expect(extendEndByMinutes('2026-08-21T07:30:00.000Z', 60)).toBe('2026-08-21T08:30:00.000Z')
  })
})
