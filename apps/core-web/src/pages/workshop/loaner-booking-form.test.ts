import { describe, expect, it } from 'vitest'
import { changedBookingFields, isValidBookingRange, normalizeBookingNotes, previewBookingNote } from './loaner-booking-form'

describe('loaner booking form helpers', () => {
  it('trims notes and treats blank as no note', () => {
    expect(normalizeBookingNotes('  Kindersitz ')).toBe('Kindersitz')
    expect(normalizeBookingNotes('   ')).toBeNull()
  })

  it('accepts only a range whose end is after the start', () => {
    expect(isValidBookingRange('2026-10-10T08:00', '2026-10-10T09:00')).toBe(true)
    expect(isValidBookingRange('2026-10-10T08:00', '2026-10-10T08:00')).toBe(false)
    expect(isValidBookingRange('', '2026-10-10T08:00')).toBe(false)
  })

  it('cuts only long notes, at a word edge', () => {
    expect(previewBookingNote('kurz')).toBeNull()
    const preview = previewBookingNote('wort '.repeat(30))
    expect(preview).toMatch(/wort…$/)
    expect(preview!.length).toBeLessThanOrEqual(81)
  })

  it('sends only the fields that differ from the saved booking', () => {
    const saved = { plannedFrom: '2026-10-10T08:00:00.000Z', plannedTo: '2026-10-12T18:00:00.000Z', workshopOrderId: 'o-1', notes: 'Alt' }
    expect(changedBookingFields(saved, { ...saved, notes: 'Neu' })).toEqual({ notes: 'Neu' })
    expect(changedBookingFields(saved, { ...saved, plannedTo: '2026-10-12T19:00:00.000Z' })).toEqual({
      plannedTo: '2026-10-12T19:00:00.000Z',
    })
    expect(changedBookingFields(saved, { ...saved, workshopOrderId: null, notes: null })).toEqual({
      workshopOrderId: null,
      notes: null,
    })
    expect(changedBookingFields(saved, saved)).toEqual({})
    expect(
      changedBookingFields({ ...saved, plannedFrom: '2026-10-10T08:00:30.250Z' }, { ...saved, notes: 'Neu' }),
    ).toEqual({ notes: 'Neu' })
  })
})
