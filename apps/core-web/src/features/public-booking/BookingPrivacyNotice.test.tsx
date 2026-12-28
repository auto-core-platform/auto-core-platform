import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PublicBookingProfile } from '@/api/public-online-booking'
import { BookingPrivacyNotice } from './BookingPrivacyNotice'

const profile: PublicBookingProfile = {
  workshopName: 'Default Workshop',
  siteName: 'Vienna Workshop',
  addressStreet: 'Hauptstraße 1',
  addressZip: '1010',
  addressCity: 'Wien',
  privacyNoticeUrl: 'https://example.at/datenschutz',
  phone: null,
  timezone: 'Europe/Vienna',
  maxDaysAhead: 42,
  minLeadHours: 24,
  holdTtlHours: 24,
  emailDeliveryAvailable: true,
  retention: { unverifiedDays: 7, decidedDays: 90 },
  appointmentTypes: [],
}

describe('BookingPrivacyNotice (AUT-3794)', () => {
  afterEach(cleanup)

  it('names the legal entity with its address and links the privacy policy', () => {
    render(<BookingPrivacyNotice profile={profile} />)
    expect(screen.getByText('Verantwortlich: Default Workshop, Hauptstraße 1, 1010 Wien.')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Datenschutzerklärung' })
    expect(link).toHaveAttribute('href', 'https://example.at/datenschutz')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveClass('min-h-11')
  })

  it('shows no link and no dangling comma when nothing is maintained', () => {
    render(
      <BookingPrivacyNotice
        profile={{ ...profile, privacyNoticeUrl: null, addressStreet: null, addressZip: null, addressCity: null }}
      />,
    )
    expect(screen.getByText('Verantwortlich: Default Workshop.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
