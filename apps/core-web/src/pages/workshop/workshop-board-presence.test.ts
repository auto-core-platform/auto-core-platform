import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { i18n } from '@/lib/i18n'
import { boardAbsentAssignedMessage, boardPresenceText, isBoardPresenceAbsent } from './workshop-board-presence'

const t = i18n.getFixedT('de', 'workshop')

describe('workshop-board-presence (AUT-1868)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('writes the status as short text', () => {
    const base = { presentSince: null, leaveUntil: null }
    expect(boardPresenceText(t, { ...base, presenceStatus: 'NOT_PRESENT' })).toBe('noch nicht da')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'PAUSED' })).toBe('Pause')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'AT_DOCTOR' })).toBe('Beim Arzt')
    expect(boardPresenceText(t, { ...base, presenceStatus: 'ON_LEAVE', leaveUntil: '2026-12-10' })).toBe(
      'Abwesend bis 10.12.',
    )
    expect(
      boardPresenceText(t, { ...base, presenceStatus: 'ON_LEAVE', leaveUntil: '2026-12-21', leaveDayPart: 'MORNING' }),
    ).toBe('Abwesend bis 21.12. (Vormittag)')
    expect(
      boardPresenceText(t, { ...base, presenceStatus: 'PRESENT', presentSince: '2026-01-15T06:02:00.000Z' }),
    ).toMatch(/^da seit \d{2}:\d{2}$/)
  })

  it('AUT-3751: names the year only when the leave ends outside the running year, in DE and EN', () => {
    const leave = { presenceStatus: 'ON_LEAVE' as const, presentSince: null }
    const en = i18n.getFixedT('en', 'workshop')
    expect(boardPresenceText(t, { ...leave, leaveUntil: '2026-12-31' })).toBe('Abwesend bis 31.12.')
    expect(boardPresenceText(t, { ...leave, leaveUntil: '2027-01-06' })).toBe('Abwesend bis 06.01.2027')
    expect(boardPresenceText(en, { ...leave, leaveUntil: '2026-12-23' })).toBe('Absent until 23.12.')
  })

  it('AUT-3751: the warning for booked leave says "Abwesend" once, without the kind', () => {
    const leave = { presenceStatus: 'ON_LEAVE' as const, presentSince: null, leaveUntil: '2026-12-23' }
    const en = i18n.getFixedT('en', 'workshop')
    expect(boardAbsentAssignedMessage(t, 'Cem', leave)).toBe('Cem: Abwesend bis 23.12. – zugewiesen')
    expect(boardAbsentAssignedMessage(t, 'Cem', { ...leave, leaveDayPart: 'AFTERNOON' })).toBe(
      'Cem: Abwesend bis 23.12. (Nachmittag) – zugewiesen',
    )
    expect(boardAbsentAssignedMessage(en, 'Cem', leave)).toBe('Cem: Absent until 23.12. – assigned')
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

describe('absence warning and the appointment (AUT-3752)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'))
  })
  afterAll(() => {
    vi.useRealTimers()
  })
  const base = { presentSince: null, leaveUntil: null }

  it('not clocked in: warns for an appointment today, not for a later day (Vienna date)', () => {
    const late = { ...base, presenceStatus: 'NOT_PRESENT' as const }
    expect(boardAbsentAssignedMessage(t, 'Cem', late, { scheduledStartAt: '2026-12-10T12:00:00.000Z' })).not.toBeNull()
    expect(boardAbsentAssignedMessage(t, 'Cem', late, { scheduledStartAt: '2026-12-10T23:30:00.000Z' })).toBeNull()
  })

  it('on leave without an appointment or a leave end still warns', () => {
    const leave = { ...base, presenceStatus: 'ON_LEAVE' as const }
    expect(boardAbsentAssignedMessage(t, 'Cem', leave, { scheduledStartAt: null })).not.toBeNull()
    expect(boardAbsentAssignedMessage(t, 'Cem', leave, { scheduledStartAt: '2026-12-30T08:00:00.000Z' })).not.toBeNull()
  })
})
