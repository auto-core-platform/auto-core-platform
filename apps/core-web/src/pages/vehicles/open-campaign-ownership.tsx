import { useTranslation } from 'react-i18next'
import type { OpenNoticeOwnership } from '@/api/vehicle-notices'
import { Badge } from '@/components/ui/badge'
import type { OpenCampaignRow } from './open-campaign-planning'

const OWNERSHIP_KEYS = ['all', 'CUSTOMER', 'STOCK'] as const

export function ownershipFromSelectValue(value: string): OpenNoticeOwnership | undefined {
  return value === 'CUSTOMER' || value === 'STOCK' ? value : undefined
}

/** Badge key of a row: dealer stock by its role, or a customer vehicle without an assigned customer; none for a normal customer vehicle. */
export function ownershipBadgeKey(vehicle: OpenCampaignRow['vehicle']): 'NEW' | 'USED' | 'DEMO' | 'noCustomer' | null {
  if (vehicle.inventory_role !== 'CUSTOMER') return vehicle.inventory_role
  return vehicle.customer_id ? null : 'noCustomer'
}

export function OwnershipSelect({ value, onChange }: { value: OpenNoticeOwnership | undefined; onChange: (value: string) => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='space-y-1'>
      <label htmlFor='open-campaigns-ownership' className='text-sm font-medium leading-none'>
        {t('openCampaigns.filters.ownership')}
      </label>
      <select data-list-filter
        id='open-campaigns-ownership'
        value={value ?? 'all'}
        onChange={(event) => onChange(event.target.value)}
        className='flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm'
      >
        {OWNERSHIP_KEYS.map((key) => (
          <option key={key} value={key}>
            {t(`openCampaigns.ownership.${key}`)}
          </option>
        ))}
      </select>
    </div>
  )
}

export function OwnershipBadge({ vehicle }: { vehicle: OpenCampaignRow['vehicle'] }) {
  const { t } = useTranslation('vehicles')
  const key = ownershipBadgeKey(vehicle)
  if (!key) return null
  return (
    <Badge variant='secondary' data-testid='open-campaign-ownership'>
      {t(`openCampaigns.ownership.${key}`)}
    </Badge>
  )
}
