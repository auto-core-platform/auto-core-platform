import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { PublicEstimateView } from '@/api/public-estimate-approvals'
import { formatCurrency } from '@/lib/format'

const MIN_NAME_PART_LENGTH = 2
const MAX_NAME_PART_LENGTH = 60

export interface OrdererName {
  first: string
  last: string
}

/** The estimate's customer is proposed; the person ordering can change it. */
export function proposedName(customer: PublicEstimateView['customer']): OrdererName {
  return { first: customer.first_name, last: customer.last_name }
}

export function isCompleteName(name: OrdererName): boolean {
  return [name.first, name.last].every((part) => part.trim().length >= MIN_NAME_PART_LENGTH)
}

export function fullName(name: OrdererName): string {
  return `${name.first.trim()} ${name.last.trim()}`
}

export function OrdererNameFields({
  name,
  disabled,
  onChange,
}: {
  name: OrdererName
  disabled: boolean
  onChange: (name: OrdererName) => void
}) {
  const { t } = useTranslation('workshop')
  const fields = [
    { key: 'first', label: t('publicEstimateApproval.firstName'), autoComplete: 'given-name' },
    { key: 'last', label: t('publicEstimateApproval.lastName'), autoComplete: 'family-name' },
  ] as const
  return (
    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
      {fields.map((field) => (
        <div key={field.key} className='space-y-1.5'>
          <Label htmlFor={`approval-${field.key}-name`}>{field.label} *</Label>
          <Input
            id={`approval-${field.key}-name`}
            className='min-h-11'
            value={name[field.key]}
            maxLength={MAX_NAME_PART_LENGTH}
            autoComplete={field.autoComplete}
            aria-required='true'
            disabled={disabled}
            onChange={(event) => onChange({ ...name, [field.key]: event.target.value })}
          />
        </div>
      ))}
    </div>
  )
}

/** What the order button does, with the price directly above it (§ 8 Abs. 2 FAGG, § 312j Abs. 3 BGB). */
export function OrderSummary({ view }: { view: PublicEstimateView }) {
  const { t } = useTranslation('workshop')
  const { seller, vehicle, totals } = view
  const statement = vehicle.plate
    ? t('publicEstimateApproval.orderStatement', { business: seller.name, plate: vehicle.plate })
    : t('publicEstimateApproval.orderStatementNoPlate', {
        business: seller.name,
        vehicle: `${vehicle.make} ${vehicle.model}`.trim(),
      })
  return (
    <div id='approval-order-summary' className='space-y-1 text-sm break-words' data-testid='order-summary'>
      <p className='font-semibold'>{statement}</p>
      <p>{t('publicEstimateApproval.orderPrice', { amount: formatCurrency(Number(totals.total_gross)) })}</p>
    </div>
  )
}

/** Instead of the order button for a private customer who was never in the shop (AUT-3885). */
export function RemoteOnlyNotice({ seller }: { seller: PublicEstimateView['seller'] }) {
  const { t } = useTranslation('workshop')
  const contact = [
    seller.phone,
    seller.address_street,
    [seller.address_zip, seller.address_city].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <p className='rounded-md border bg-white p-3 text-sm break-words' data-testid='remote-only-notice'>
      {t('publicEstimateApproval.remoteOnly', { contact })}
    </p>
  )
}
