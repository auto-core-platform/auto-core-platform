import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CustomerNameLink } from '@/components/customers/customer-contact-cells'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { Badge } from '@/components/ui/badge'
import type { EstimateListRow } from '@/features/actions/estimate-row-actions'
import { useIsMobile } from '@/hooks/use-mobile'

/**
 * Customer and phone in one table column (AUT-3900): name, the number as text and, with phone consent, a 44 px call
 * button. The phone list shows the phone as its own field, so it gets the name only.
 */
export function EstimateCustomerCell({ row, showPhone }: { row: EstimateListRow; showPhone: boolean }) {
  const isMobile = useIsMobile()
  const { t } = useTranslation('vehicles')
  const phone = showPhone && !isMobile ? row.customer_phone : null
  const name = row.customer_name ? (
    <CustomerNameLink
      customerId={row.customer_id}
      name={row.customer_name}
      className="md:min-h-11"
      // Two lines at most, so a long name never makes the table row taller than 90 px.
      nameClassName={isMobile ? undefined : 'line-clamp-2 break-words'}
    />
  ) : (
    '—'
  )
  if (isMobile) return name
  // The minimum width keeps a long name readable when the table squeezes its columns.
  if (!phone) return <div className="min-w-40">{name}</div>
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-40">
        <div>{name}</div>
        <div className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          {phone}
          {row.phone_contact === 'BLOCKED' ? (
            <Badge variant="destructive" className="py-0" data-testid="customer-no-call-badge">
              {t('customerContact.noCall')}
            </Badge>
          ) : null}
        </div>
      </div>
      {row.phone_consent_allowed ? (
        <a
          href={`tel:${phone}`}
          aria-label={phone}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border text-primary"
          onClick={(event) => event.stopPropagation()}
        >
          <Phone className="h-4 w-4" />
        </a>
      ) : null}
      {/* A consent covers the preferred number only. */}
      <CustomerOtherPhones phones={row.further_phones} shown={[phone]} callable={false} />
    </div>
  )
}
