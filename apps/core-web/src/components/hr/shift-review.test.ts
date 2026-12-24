import { createInstance } from 'i18next'
import { describe, expect, it } from 'vitest'

import enHr from '../../../../../locales/en/hr.json'
import type { AttendanceEvent } from '@/api/hr'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { findShiftReviews, shiftReviewNotes } from './shift-review'

registerGermanUiForTests()

function ev(id: string, type: AttendanceEvent['type'], occurredAt: string, extra: Partial<AttendanceEvent> = {}): AttendanceEvent {
  return { id, employeeId: 'a', type, source: 'SELF', occurredAt, voided: false, needsReview: false, ...extra } as AttendanceEvent
}

const long = { needsReview: true }
// 06:00 to 21:30 Vienna (CET)
const longShift = [ev('in', 'CLOCK_IN', '2026-11-03T05:00:00Z', long), ev('out', 'CLOCK_OUT', '2026-11-03T20:30:00Z', long)]

describe('findShiftReviews', () => {
  it('lists a self-ended long shift once, as long with its gross length', () => {
    expect(findShiftReviews(longShift)).toMatchObject([{ reason: 'LONG', minutes: 930, anchor: { id: 'out' } }])
  })

  it('calls a shift auto-closed when the job ended it, also when it is long, and lists it once', () => {
    const shift = [longShift[0], ev('auto', 'CLOCK_OUT', '2026-11-03T20:30:00Z', { needsReview: true, source: 'AUTO_SHIFT_CLOSE' })]
    expect(findShiftReviews(shift)).toMatchObject([{ reason: 'AUTO', minutes: null, anchor: { id: 'auto' }, eventIds: ['in', 'auto'] }])
  })

  it('keeps one item across a break and separates employees and shifts, newest first', () => {
    const events = [
      longShift[0], ev('pause', 'PAUSE', '2026-11-03T11:00:00Z'), ev('resume', 'CLOCK_IN', '2026-11-03T11:30:00Z'), longShift[1],
      ...longShift.map((event) => ({ ...event, id: `b-${event.id}`, employeeId: 'b', occurredAt: event.occurredAt.replace('11-03', '11-04') })),
    ]
    expect(findShiftReviews(events).map((review) => [review.anchor.id, review.minutes])).toEqual([['b-out', 930], ['out', 930]])
  })

  it('gives no length when the start of the shift is not loaded', () => {
    const tail = [ev('resume', 'CLOCK_IN', '2026-11-04T00:30:00Z'), ev('out', 'CLOCK_OUT', '2026-11-04T03:00:00Z', long)]
    expect(findShiftReviews(tail)).toMatchObject([{ reason: 'LONG', minutes: null }])
  })

  it('claims no reason when the end of the shift is not loaded', () => {
    const head = [longShift[0]]
    expect(findShiftReviews(head)).toMatchObject([{ reason: 'OPEN', minutes: null }])
    expect([...shiftReviewNotes(i18n.getFixedT('de', 'hr'), head).values()]).toEqual(['Schicht prüfen'])
  })

  it('is empty without flagged entries and ignores voided ones', () => {
    expect(findShiftReviews([])).toEqual([])
    expect(findShiftReviews(longShift.map((event) => ({ ...event, voided: true })))).toEqual([])
  })
})

describe('shiftReviewNotes', () => {
  it('puts one German note on the end of the shift', () => {
    expect([...shiftReviewNotes(i18n.getFixedT('de', 'hr'), longShift)]).toEqual([['out', 'Lange Schicht (15:30 h)']])
  })

  it('has an English text for both reasons', async () => {
    const english = createInstance()
    await english.init({ lng: 'en', resources: { en: { hr: enHr } }, interpolation: { escapeValue: false } })
    const auto = [ev('auto', 'CLOCK_OUT', '2026-11-03T20:30:00Z', { needsReview: true, source: 'AUTO_SHIFT_CLOSE' })]
    const t = english.getFixedT('en', 'hr')
    expect([...shiftReviewNotes(t, longShift).values(), ...shiftReviewNotes(t, auto).values()]).toEqual(['Long shift (15:30 h)', 'Closed automatically'])
  })
})
