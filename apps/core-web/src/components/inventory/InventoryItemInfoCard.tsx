import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { InventoryItem } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
  AvailabilityField,
  BrandField,
  CategoryField,
  ItemNumbersInfo,
  LocationField,
  NameField,
  OnOrderField,
  PriceField,
  RevenueGroupField,
  SkuField,
} from './inventory-item-info-fields'
import { PartStatusBadge } from './PartStatusBadge'

interface InventoryItemInfoCardProps {
  item: InventoryItem
  action?: ReactNode
  variant?: 'compact' | 'expanded'
  className?: string
  contentClassName?: string
  editable?: boolean
  onChange?: (patch: Partial<InventoryItem>) => void
  brandOptions?: Array<{ id: number; name: string }>
  /** Purchase figures under the retail price; the slot itself decides who sees them. */
  costInfo?: ReactNode
}

export function InventoryItemInfoCard({
  item,
  action,
  variant = 'compact',
  className,
  contentClassName,
  editable = false,
  onChange,
  brandOptions = [],
  costInfo,
}: InventoryItemInfoCardProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const isExpanded = variant === 'expanded'
  const brandList = Array.isArray(brandOptions) ? brandOptions : []

  return (
    <Card className={cn('min-w-0', className)}>
      <CardHeader className={cn('flex flex-row items-center justify-between space-y-0', isExpanded && 'items-start')}>
        <div>
          <CardTitle className="text-base font-semibold">{t('itemInfoCard.title')}</CardTitle>
        </div>
        <PartStatusBadge inactive={item.inactive} discontinued={item.discontinued} />
        {action && <div>{action}</div>}
      </CardHeader>
      <CardContent className={cn('space-y-4 text-sm', isExpanded && 'space-y-5', contentClassName)}>
        <div className="grid min-w-0 grid-cols-2 gap-4">
          <SkuField item={item} editable={editable} />
          <BrandField item={item} editable={editable} onChange={onChange} brandList={brandList} />
        </div>

        <NameField item={item} editable={editable} onChange={onChange} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <PriceField item={item} editable={editable} onChange={onChange} />
          <AvailabilityField item={item} editable={editable} />
        </div>

        {costInfo}

        <OnOrderField item={item} />

        <CategoryField item={item} editable={editable} onChange={onChange} />
        <RevenueGroupField item={item} />
        <ItemNumbersInfo item={item} />
        <LocationField item={item} editable={editable} />
      </CardContent>
    </Card>
  )
}
