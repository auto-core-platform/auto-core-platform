import { describe, expect, it } from 'vitest'
import { finalizeBookingSlug, slugifyBookingSlug } from './booking-slug'

describe('booking slug', () => {
  it('turns umlauts and spaces into a valid slug', () => {
    expect(slugifyBookingSlug('Autohaus Müller')).toBe('autohaus-mueller')
    expect(slugifyBookingSlug('Straße Öl & Äpfel')).toBe('strasse-oel-aepfel')
  })

  it('handles decomposed umlauts (NFD)', () => {
    expect(slugifyBookingSlug('Mu\u0308ller')).toBe('mueller')
  })

  it('keeps a trailing hyphen while typing but trims it when finalized', () => {
    expect(slugifyBookingSlug('auto ')).toBe('auto-')
    expect(finalizeBookingSlug('  -Auto  Haus- ')).toBe('auto-haus')
  })

  it('limits the length to 48 characters', () => {
    expect(slugifyBookingSlug('a'.repeat(60))).toHaveLength(48)
  })
})
