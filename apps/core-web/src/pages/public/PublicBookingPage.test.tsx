import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PublicBookingPage } from './PublicBookingPage'

const fetchBookingProfile = vi.fn()

vi.mock('@/api/public-online-booking', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/public-online-booking')>()
  return { ...actual, fetchBookingProfile: (...args: unknown[]) => fetchBookingProfile(...args) }
})
vi.mock('@/features/public-booking/BookingFlow', () => ({ BookingFlow: () => null }))

const profile = {
  workshopName: 'Default Workshop',
  siteName: 'Vienna Workshop',
  addressStreet: 'Hauptstraße 1',
  addressZip: '1010',
  addressCity: 'Wien',
  phone: null,
}

describe('PublicBookingPage header (AUT-3794)', () => {
  afterEach(cleanup)

  it('names the legal entity as the mails do, with the site and the address below', async () => {
    fetchBookingProfile.mockResolvedValue(profile)
    render(<PublicBookingPage slug='nord' />)
    expect(await screen.findByText('Default Workshop')).toBeInTheDocument()
    expect(screen.getByText('Vienna Workshop · Hauptstraße 1, 1010 Wien')).toBeInTheDocument()
  })

  it('does not repeat a site named like the legal entity', async () => {
    fetchBookingProfile.mockResolvedValue({ ...profile, siteName: 'Default Workshop' })
    render(<PublicBookingPage slug='nord' />)
    expect(await screen.findByText('Hauptstraße 1, 1010 Wien')).toBeInTheDocument()
    expect(screen.getAllByText('Default Workshop')).toHaveLength(1)
  })
})
