import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { Badge } from '@/components/ui/badge'
import { CustomerBlockBadge, isCustomerBlocked } from './CustomerBlockBadge'

export type CustomerContactHint = components['schemas']['CustomerContactHintDto']

/** Customer block (with its reason where the API sends one) and the contact ban next to a name in a call list. */
export function CustomerContactHintBadges({ hint }: { hint: CustomerContactHint | null | undefined }) {
  const { t } = useTranslation('vehicles')
  if (!hint || (!isCustomerBlocked(hint.block_level) && !hint.do_not_contact)) return null
  return (
    <span className="flex flex-wrap items-center gap-1.5 whitespace-normal" data-testid="customer-contact-hint">
      <CustomerBlockBadge blockLevel={hint.block_level} blockReason={hint.block_reason} />
      {hint.do_not_contact ? <Badge variant="destructive">{t('customerContact.doNotContact')}</Badge> : null}
    </span>
  )
}
