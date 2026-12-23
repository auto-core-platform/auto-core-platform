import { Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { cn } from '@/lib/utils'
import type { PublicBookingProfile } from '@/api/public-online-booking'

type BookingTypePickerProps = {
  types: PublicBookingProfile['appointmentTypes']
  value: string | null
  error?: string
  onChange: (typeId: string) => void
}

/** One selectable card per bookable type (a native radio inside, so keyboard and screen readers work as usual). */
export function BookingTypePicker({ types, value, error, onChange }: BookingTypePickerProps) {
  const { t } = useTranslation('workshop')
  return (
    <div
      role='radiogroup'
      aria-label={t('publicBooking.typeGroup')}
      aria-required='true'
      className='grid grid-cols-1 gap-2 sm:grid-cols-2'
      {...fieldInvalidProps('booking-type-error', error)}
    >
      {error && (
        <div className='sm:col-span-2'>
          <FieldError id='booking-type-error' message={error} />
        </div>
      )}
      {types.map((type) => {
        const checked = value === type.id
        return (
          <label
            key={type.id}
            className={cn(
              'flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm transition-colors',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background',
              checked
                ? 'border-primary bg-primary/5 ring-1 ring-primary shadow-xs'
                : 'border-input hover:border-primary/60 hover:bg-muted/40',
            )}
          >
            <input
              type='radio'
              name='appointment-type'
              className='h-5 w-5 shrink-0 accent-primary focus-visible:outline-none'
              checked={checked}
              onChange={() => onChange(type.id)}
            />
            <span className='block min-w-0 flex-1 break-words font-semibold text-foreground'>
              {type.name}
              <span className='mt-0.5 flex items-center gap-1 text-xs font-normal text-muted-foreground'>
                <Clock aria-hidden='true' className='h-3.5 w-3.5' />
                {t('publicBooking.duration', { minutes: type.durationMinutes })}
              </span>
            </span>
          </label>
        )
      })}
    </div>
  )
}
