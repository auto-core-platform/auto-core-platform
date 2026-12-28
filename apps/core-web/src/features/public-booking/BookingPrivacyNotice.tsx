import { useTranslation } from 'react-i18next'
import type { PublicBookingProfile } from '@/api/public-online-booking'
import { formatBookingAddress } from './booking-address'

/**
 * The Art. 13 notice (ADR-0041 §9.1): visible, directly above the submit button, no checkbox, and no marketing
 * option. Information is given, not consented to.
 */
export function BookingPrivacyNotice({ profile }: { profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  const address = formatBookingAddress(profile)
  return (
    <section
      aria-labelledby='booking-privacy-title'
      data-testid='booking-privacy-notice'
      className='space-y-1 rounded-md border border-border bg-muted p-3 text-xs text-muted-foreground'
    >
      <h2 id='booking-privacy-title' className='font-semibold'>
        {t('publicBooking.privacy.title')}
      </h2>
      <p>
        {t('publicBooking.privacy.controller', {
          name: profile.workshopName,
          address: address ? `, ${address}` : '',
        })}
      </p>
      {profile.privacyNoticeUrl && (
        <p>
          <a
            href={profile.privacyNoticeUrl}
            target='_blank'
            rel='noopener noreferrer'
            className='inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2'
          >
            {t('publicBooking.privacy.link')}
          </a>
        </p>
      )}
      <p>{t('publicBooking.privacy.purpose')}</p>
      <p>{t('publicBooking.privacy.retention', profile.retention)}</p>
      <p>{t('publicBooking.privacy.noMarketing')}</p>
    </section>
  )
}
