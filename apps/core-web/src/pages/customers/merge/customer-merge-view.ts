import type { CustomerMergeFieldGroup, CustomerMergePreview } from '@/api/customer-merge'
import { isSamePhone } from '@/lib/phone-digits'
import { formatCurrency } from '@/lib/utils'

type MergeCustomer = CustomerMergePreview['source']['customer']

type FormatDays = (days: unknown) => string

const PARTS: Record<CustomerMergeFieldGroup, (customer: MergeCustomer, formatDays: FormatDays) => unknown[]> = {
  name: (c) => [c.company_name, c.title, c.first_name, c.last_name, c.title_suffix],
  email: (c) => [c.email],
  phone: (c) => [c.phone],
  address: (c) => [c.address_street, [c.address_zip, c.address_city].filter(Boolean).join(' ')],
  vatId: (c) => [c.vat_id],
  // AUT-4520: "sofort" shows as 0 days.
  paymentTerms: (c, formatDays) => [
    formatDays(c.payment_mode === 'IMMEDIATE' ? 0 : c.payment_terms_days),
    c.payment_terms_text,
    c.credit_limit ? formatCurrency(Number(c.credit_limit)) : null,
    c.parts_discount_percent ? `${Number(c.parts_discount_percent)} %` : null,
  ],
  language: (c) => [c.preferred_language?.toString().toUpperCase()],
}

export const MERGE_FIELD_GROUPS = Object.keys(PARTS) as CustomerMergeFieldGroup[]

export function describeMergeField(
  customer: MergeCustomer,
  group: CustomerMergeFieldGroup,
  formatDays: FormatDays = (days) => String(days ?? ''),
): string {
  return PARTS[group](customer, formatDays)
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(group === 'name' ? ' ' : ', ')
}

/** The numbers after the merge: the preferred number of the chosen side first, then the order of the preview. */
export function phonesAfterMerge(preview: CustomerMergePreview, side: 'source' | 'target' | undefined) {
  const preferred = side ? preview[side].customer.phone : null
  const isPreferred = (entry: CustomerMergePreview['phones'][number]) => isSamePhone(entry.phone, preferred)
  return [...preview.phones.filter(isPreferred), ...preview.phones.filter((entry) => !isPreferred(entry))]
}

/** Only the groups that differ need a choice. */
export function differingMergeFields({ source, target }: CustomerMergePreview): CustomerMergeFieldGroup[] {
  return MERGE_FIELD_GROUPS.filter(
    (group) => describeMergeField(source.customer, group) !== describeMergeField(target.customer, group),
  )
}
