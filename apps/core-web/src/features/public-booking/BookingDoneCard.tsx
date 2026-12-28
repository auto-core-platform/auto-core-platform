import { CalendarCheck, Car, CheckCircle2, Clock, MapPin } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicBookingHold, PublicBookingProfile } from '@/api/public-online-booking'
import { formatDateTime } from '@/lib/format'
import { formatBookingAddress } from './booking-address'
import { formatSlotStart } from './slot-helpers'

type BookingDoneCardProps = {
  profile: PublicBookingProfile
  hold: PublicBookingHold
  typeName: string
  plate: string
}

function Fact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className='flex items-start gap-2'>
      <Icon aria-hidden='true' className='mt-0.5 h-4 w-4 shrink-0 text-primary' />
      <span className='min-w-0 break-words'>{children}</span>
    </p>
  )
}

/**
 * The end of the public booking flow (AUT-3803): the request arrived but is not confirmed yet, with what was asked
 * for, where, and by when the workshop answers.
 */
export function BookingDoneCard({ profile, hold, typeName, plate }: BookingDoneCardProps) {
  const { t } = useTranslation('workshop')
  const address = formatBookingAddress(profile)
  return (
    <section data-testid='booking-done' className='space-y-5 py-4 text-center'>
      <span className='mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary'>
        <CheckCircle2 aria-hidden='true' className='h-9 w-9' />
      </span>
      <div className='space-y-1'>
        <h2 className='text-xl font-semibold'>{t('publicBooking.done.title')}</h2>
        <p className='text-sm text-muted-foreground'>{t('publicBooking.done.pending')}</p>
      </div>
      <div className='space-y-2 rounded-xl border bg-card p-4 text-left text-sm'>
        <div className='font-medium'>
          <Fact icon={CalendarCheck}>
            {t('publicBooking.done.slot', {
              slot: formatSlotStart(hold.slotStartAt, profile.timezone),
              type: typeName,
            })}
          </Fact>
        </div>
        <Fact icon={Car}>{t('publicBooking.done.plate', { plate: plate.trim().toUpperCase() })}</Fact>
        {address && <Fact icon={MapPin}>{address}</Fact>}
        <Fact icon={Clock}>
          {t('publicBooking.done.hearBy', {
            date: formatDateTime(hold.holdExpiresAt, { timeZone: profile.timezone }),
          })}
        </Fact>
      </div>
      <p className='text-sm text-muted-foreground'>{t('publicBooking.done.thanks', { name: profile.workshopName })}</p>
    </section>
  )
}
