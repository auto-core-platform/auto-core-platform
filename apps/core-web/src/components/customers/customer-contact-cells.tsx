import { Mail, Phone } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const LINK_CLASS =
  'inline-flex min-h-11 items-center gap-1.5 text-primary underline-offset-4 hover:underline md:min-h-0'

/** Customer name as a real link to the customer (new tab with Ctrl+click); plain text without an id. */
export function CustomerNameLink({
  customerId,
  name,
  className,
  nameClassName,
}: {
  customerId: string | null
  name: string
  className?: string
  /** Styles the name text itself, e.g. a line limit; the full name then also shows as `title`. */
  nameClassName?: string
}) {
  const text = nameClassName ? (
    <span className={nameClassName} title={name}>
      {name}
    </span>
  ) : (
    name
  )
  if (!customerId) return <span>{text}</span>
  return (
    <Link
      to={`/customers/${customerId}`}
      className={cn(LINK_CLASS, className)}
      data-testid="customer-name-link"
      onClick={(event) => event.stopPropagation()}
    >
      {text}
    </Link>
  )
}

/**
 * Phone of a customer. Only with phone consent it is a `tel:` link; without it the number stays plain text with a
 * "do not call" badge, so nobody calls without permission.
 */
export function CustomerPhoneCell({
  phone,
  phoneConsentAllowed,
  showNoCallBadge = true,
  emDash,
}: {
  phone: string | null
  phoneConsentAllowed: boolean
  /** False when the call is not allowed but also not blocked ("unknown"): plain number, no badge (AUT-2534). */
  showNoCallBadge?: boolean
  emDash: string
}) {
  const { t } = useTranslation('vehicles')
  if (!phone) return <span>{emDash}</span>
  if (phoneConsentAllowed) {
    return (
      <a href={`tel:${phone}`} className={LINK_CLASS} onClick={(event) => event.stopPropagation()}>
        <Phone className="h-3.5 w-3.5 shrink-0" />
        <span>{phone}</span>
      </a>
    )
  }
  if (!showNoCallBadge) return <span className="text-muted-foreground">{phone}</span>
  return (
    <div className="space-y-1">
      <div className="text-muted-foreground">{phone}</div>
      <Badge variant="destructive" data-testid="customer-no-call-badge">
        {t('customerContact.noCall')}
      </Badge>
    </div>
  )
}

/** E-mail of a customer as a `mailto:` link; plain text when the customer must not be contacted. */
export function CustomerEmailCell({ email, linked = true, emDash }: { email: string | null; linked?: boolean; emDash: string }) {
  if (!email) return <span>{emDash}</span>
  if (!linked) return <span className="break-all text-muted-foreground">{email}</span>
  return (
    <a href={`mailto:${email}`} className={LINK_CLASS} onClick={(event) => event.stopPropagation()}>
      <Mail className="h-3.5 w-3.5 shrink-0" />
      <span className="break-all">{email}</span>
    </a>
  )
}
