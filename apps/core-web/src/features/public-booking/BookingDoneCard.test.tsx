import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PublicBookingProfile } from '@/api/public-online-booking'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { BookingDoneCard } from './BookingDoneCard'

const DAY = 86_400_000
const hold = {
  requestId: 'r-1',
  status: 'HELD' as const,
  slotStartAt: new Date(Date.now() + 3 * DAY).toISOString(),
  slotEndAt: new Date(Date.now() + 3 * DAY + 3_600_000).toISOString(),
  holdExpiresAt: new Date(Date.now() + DAY).toISOString(),
}
const profile = {
  workshopName: 'Werkstatt Nord',
  addressStreet: 'Hauptstrasse 1',
  addressZip: '1010',
  addressCity: 'Wien',
  timezone: 'Europe/Vienna',
} as PublicBookingProfile

const renderCard = (over: Partial<PublicBookingProfile> = {}) =>
  render(<BookingDoneCard profile={{ ...profile, ...over }} hold={hold} typeName='Service' plate=' w-12345x ' />)

describe('BookingDoneCard (AUT-3803)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('de')
  })

  it.each([
    ['de', 'Anfrage erhalten – noch nicht bestätigt', 'Kennzeichen: W-12345X', /Sie hören bis .+ von uns\./],
    ['en', 'Request received – not yet confirmed', 'Licence plate: W-12345X', /You will hear from us by .+\./],
  ])('says in %s that the confirmation is missing and shows type, plate, address and deadline', async (language, title, plate, hearBy) => {
    await i18n.changeLanguage(language)
    await ensureNamespaceLoaded('workshop')
    renderCard()
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByText(/Service/)).toBeInTheDocument()
    expect(screen.getByText(plate)).toBeInTheDocument()
    expect(screen.getByText('Hauptstrasse 1, 1010 Wien')).toBeInTheDocument()
    expect(screen.getByText(hearBy)).toBeInTheDocument()
  })

  it('leaves the address line out when the workshop has none', () => {
    const { container } = renderCard({ addressStreet: null, addressZip: null, addressCity: null })
    expect(container.querySelector('.lucide-map-pin')).not.toBeInTheDocument()
  })
})
