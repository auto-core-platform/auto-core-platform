import { useTranslation } from 'react-i18next'
import { Mail, Phone } from 'lucide-react'
import type { ReceivableCustomerRow } from '@/api/receivables'
import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'
import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'
import { formatDateShort } from '@/lib/format'
import { useCollectionOutcomeLabel } from './receivable-contact-labels'

const LINK_CLASS = 'inline-flex min-h-11 min-w-0 items-center gap-1.5 text-primary underline-offset-4 hover:underline md:min-h-6 pointer-coarse:min-h-11'

/** Phone and e-mail of a debtor. A collection call needs no marketing consent, so both are always links. */
export function ReceivableReachCell({ phone, email }: Pick<ReceivableCustomerRow, 'phone' | 'email'>) {
  if (!phone && !email) return <span>–</span>
  return (
    <div className='flex min-w-0 flex-col items-start'>
      {phone && hasPhoneDigits(phone) ? (
        <a href={contactHref('phone', phone)} className={LINK_CLASS}>
          <Phone className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
          <span>{phone}</span>
        </a>
      ) : phone ? (
        <span>{phone}</span>
      ) : null}
      {email ? (
        <a href={contactHref('email', email)} className={LINK_CLASS}>
          <Mail className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
          <span className='break-all'>{email}</span>
        </a>
      ) : null}
    </div>
  )
}

/** Result, day, note and resubmission day of the latest collection call. */
export function ReceivableLastContact({ contact }: { contact: ReceivableCustomerRow['lastContact'] }) {
  const { t } = useTranslation('finance')
  const outcome = useCollectionOutcomeLabel()
  if (!contact) return <span className='text-muted-foreground'>{t('receivables.contact.none')}</span>
  const due = contact.followUpOn !== null && contact.followUpOn <= followUpInDays(0)
  return (
    <div className='min-w-0 max-w-xs space-y-0.5' data-testid='receivable-last-contact'>
      <p>
        {outcome(contact.outcome)} · {formatDateShort(contact.createdAt)}
        {contact.actorName ? ` · ${contact.actorName}` : null}
      </p>
      {contact.note ? <p className='break-words text-muted-foreground'>{contact.note}</p> : null}
      {contact.followUpOn ? (
        <p className={due ? 'font-medium text-destructive' : 'text-muted-foreground'}>
          {t('receivables.contact.followUpOnLine', { date: formatDateShort(contact.followUpOn) })}
        </p>
      ) : null}
    </div>
  )
}
