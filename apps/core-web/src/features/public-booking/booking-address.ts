import type { PublicBookingProfile } from '@/api/public-online-booking'

type AddressParts = Pick<PublicBookingProfile, 'addressStreet' | 'addressZip' | 'addressCity'>

/** "Street, ZIP City" of the workshop, leaving out empty parts; empty when no part is set. */
export function formatBookingAddress(profile: AddressParts): string {
  return [profile.addressStreet, [profile.addressZip, profile.addressCity].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
}
