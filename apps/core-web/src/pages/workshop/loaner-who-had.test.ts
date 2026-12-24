import { describe, expect, it } from 'vitest'

import { whoHadInstant, whoHadIssue } from './loaner-who-had'

describe('loaner who-had search (AUT-3984)', () => {
  it('reads date and time as Vienna wall-clock time, in winter and summer', () => {
    expect(whoHadInstant('2026-03-12', '14:00')).toBe('2026-03-12T13:00:00.000Z')
    expect(whoHadInstant('2026-07-12', '14:00')).toBe('2026-07-12T12:00:00.000Z')
  })

  it('has no instant while a field is missing or unreadable', () => {
    expect(whoHadInstant('', '14:00')).toBeNull()
    expect(whoHadInstant('2026-03-12', '')).toBeNull()
    expect(whoHadInstant('nope', '14:00')).toBeNull()
  })

  it('asks for vehicle and time, and rejects a time after now', () => {
    const now = Date.parse('2026-03-12T12:00:00.000Z')
    expect(whoHadIssue('', '2026-03-12T11:00:00.000Z', now)).toBe('missing')
    expect(whoHadIssue('v1', null, now)).toBe('missing')
    expect(whoHadIssue('v1', '2026-03-12T12:01:00.000Z', now)).toBe('future')
    expect(whoHadIssue('v1', '2026-03-12T12:00:00.000Z', now)).toBeNull()
  })
})
