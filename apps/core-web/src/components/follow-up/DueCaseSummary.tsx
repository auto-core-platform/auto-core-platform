import { useTranslation } from 'react-i18next'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { PhoneContactBadge, type PhoneContact } from '@/components/customers/phone-contact-badge'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'

export type DueCaseSummaryProps = {
  customer: string
  /** Null for private customers; '' for a company without a contact person. */
  contactPerson: string | null
  phone: string
  furtherPhones?: CustomerPhoneNumber[]
  phoneConsentAllowed: boolean
  /** Tells a customer who was never asked from one who objected (AUT-3688). */
  phoneContact: PhoneContact
  /** The customer must not be contacted: the number stays readable but is not a call link. */
  doNotContact?: boolean
  /** Plate and model; left out where the dialog heading already names them. */
  vehicle?: string
  deadlines: { label: string; value: string }[]
}

/** The number to call: a `tel:` link only with consent and without a contact ban; a missing number or consent is named. */
function CasePhone({
  phone,
  phoneConsentAllowed,
  phoneContact,
  doNotContact,
}: Pick<DueCaseSummaryProps, 'phone' | 'phoneConsentAllowed' | 'phoneContact' | 'doNotContact'>) {
  const { t } = useTranslation('vehicles')
  if (doNotContact && phone) return <span>{phone}</span>
  if (phone && phoneConsentAllowed) {
    return (
      <a
        href={`tel:${phone.replace(/[^\d+]/g, '')}`}
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {phone}
      </a>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{phone || t('dueCase.noPhone')}</span>
      {phoneConsentAllowed ? null : (
        <PhoneContactBadge state={phoneContact === 'BLOCKED' ? 'BLOCKED' : 'UNKNOWN'} tooltip={false} />
      )}
    </span>
  )
}

/** Who the user is talking to and why, on top of a contact dialog that hides the list (AUT-3693). */
export function DueCaseSummary(props: DueCaseSummaryProps) {
  const { t } = useTranslation('vehicles')
  const { customer, contactPerson, vehicle, deadlines } = props
  const emDash = t('shared.emDash')
  const rows = [
    { label: t('dueCase.customer'), value: customer || emDash },
    ...(contactPerson === null
      ? []
      : [{ label: t('dueCase.contactPerson'), value: contactPerson || t('dueCase.noContactPerson') }]),
    {
      label: t('dueCase.phone'),
      value: (
        <span className="flex flex-wrap items-center gap-1">
          <CasePhone {...props} />
          {/* A consent covers the preferred number only. */}
          <CustomerOtherPhones phones={props.furtherPhones} shown={[props.phone]} callable={false} />
        </span>
      ),
    },
    ...(vehicle ? [{ label: t('dueCase.vehicle'), value: vehicle }] : []),
    ...deadlines,
  ]
  return (
    <dl
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-md border border-border p-3 text-sm"
      data-testid="due-case-summary"
    >
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}
