import { ChevronDown, Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isSamePhone, type CustomerPhoneNumber } from '@/lib/phone-digits'
import { phoneDetails } from './customer-phone-text'

/** One number with kind and note; a `tel:` link only where a call is allowed. */
export function CustomerPhoneLine({ entry, callable }: { entry: CustomerPhoneNumber; callable: boolean }) {
  const { t } = useTranslation('common')
  const details = phoneDetails(entry, t)
  return (
    <span className='flex min-w-0 flex-wrap items-center gap-x-2 text-sm'>
      {callable && hasPhoneDigits(entry.phone) ? (
        <a
          href={contactHref('phone', entry.phone)}
          aria-label={`${t('contactValue.callLabel')}: ${entry.phone}`}
          className='inline-flex min-h-11 min-w-0 items-center break-all text-primary hover:underline'
        >
          {entry.phone}
        </a>
      ) : (
        <span className='min-w-0 break-all'>{entry.phone}</span>
      )}
      {details ? <span className='min-w-0 break-words text-muted-foreground'>{details}</span> : null}
    </span>
  )
}

type CustomerOtherPhonesProps = {
  /** Undefined: not loaded on this answer. */
  phones: CustomerPhoneNumber[] | undefined
  /** Numbers already visible next to the button. */
  shown?: (string | null | undefined)[]
  /** False where only a consent allows the call: it covers the preferred number only. */
  callable: boolean
}

/** AUT-4905: the customer's other numbers, one click away. Renders nothing without one. */
export function CustomerOtherPhones({ phones, shown = [], callable }: CustomerOtherPhonesProps) {
  const { t } = useTranslation('common')
  const others = (phones ?? []).filter((entry) => !shown.some((phone) => isSamePhone(phone, entry.phone)))
  if (others.length === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type='button'
          data-action-exempt='ui-state'
          aria-label={t('customerPhones.others')}
          className='inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
          onClick={(event) => event.stopPropagation()}
        >
          <Phone className='h-4 w-4' aria-hidden='true' />
          <ChevronDown className='h-3 w-3' aria-hidden='true' />
        </button>
      </PopoverTrigger>
      {/* Its clicks bubble through React to the table row the button sits in. */}
      <PopoverContent
        align='start'
        aria-label={t('customerPhones.others')}
        className='w-auto max-w-[calc(100vw-2rem)]'
        onClick={(event) => event.stopPropagation()}
      >
        <ul className='space-y-1'>
          {others.map((entry) => (
            <li key={entry.phone}>
              <CustomerPhoneLine entry={entry} callable={callable} />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
