import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'
import { boardAbsentAssignedMessage, boardPresenceText, isBoardPresenceAbsent } from './workshop-board-presence'

const t = i18n.getFixedT('de', 'workshop')

describe('workshop-board-presence (AUT-1868)', () => {
  it('writes the status as short text', () => {
    const base = { presentSince: null, leaveUntil: null }
    expect(boardPresenceText(t, { ...base, presenceStatus: 'NOT_PRESENT' })).toBe('noch nicht da')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'PAUSED' })).toBe('Pause')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'AT_DOCTOR' })).toBe('Beim Arzt')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'ON_LEAVE', leaveUntil: '2026-12-10' })).toBe(
      'Urlaub bis 10.12.2026',
    )
    expect(
      boardPresenceText(t, { ...base, presenceStatus: 'ON_LEAVE', leaveUntil: '2026-12-21', leaveDayPart: 'MORNING' }),
    ).toBe('Urlaub bis 21.12.2026 (Vormittag)')
    expect(
      boardPresenceText(t, { ...base, presenceStatus: 'PRESENT', presentSince: '2026-01-15T06:02:00.000Z' }),
    ).toMatch(/^da seit \d{2}:\d{2}$/)
  })

  it('treats leave and not-clocked-in as absent, everything else as present', () => {
    expect(isBoardPresenceAbsent({ presenceStatus: 'ON_LEAVE' })).toBe(true)
    expect(isBoardPresenceAbsent({ presenceStatus: 'NOT_PRESENT' })).toBe(true)
    expect(isBoardPresenceAbsent({ presenceStatus: 'PRESENT' })).toBe(false)
    expect(isBoardPresenceAbsent({ presenceStatus: 'PAUSED' })).toBe(false)
    expect(isBoardPresenceAbsent({ presenceStatus: 'UNKNOWN' })).toBe(false)
    expect(isBoardPresenceAbsent(undefined)).toBe(false)
  })

  it('builds the absence warning only for absent mechanics', () => {
    const base = { presentSince: null, leaveUntil: null }
    expect(boardAbsentAssignedMessage(t, 'Cem', { ...base, presenceStatus: 'NOT_PRESENT' })).toBe(
      'Cem ist abwesend (noch nicht da). Zugewiesen.',
    )
    expect(boardAbsentAssignedMessage(t, 'Cem', { ...base, presenceStatus: 'PRESENT' })).toBeNull()
    expect(boardAbsentAssignedMessage(t, 'Cem', undefined)).toBeNull()
  })
})
