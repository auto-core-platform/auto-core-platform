import { describe, expect, it } from 'vitest'
import { isValidBookingRange, normalizeBookingNotes, previewBookingNote } from './loaner-booking-form'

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
})
