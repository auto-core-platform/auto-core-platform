import { useTranslation } from 'react-i18next'
import type { Control } from 'react-hook-form'

import { useLaborPriceGroups, type LaborPriceGroup } from '@/api/labor'
import type { Customer } from '@/api/types'
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatCurrency } from '@/lib/format'

const NONE = 'none'

/** The groups the select offers: every active one, plus the customer's current group even when deactivated. */
export function offeredPriceGroups(groups: readonly LaborPriceGroup[], currentId: string | null | undefined) {
  return groups.filter((group) => group.is_active || group.id === currentId)
}

/**
 * Price group select: offers the active groups. A group deactivated after it was assigned stays visible as the
 * current value of this customer only.
 */
export function CustomerPriceGroupField({ control, enabled }: { control: Control<Partial<Customer>>; enabled: boolean }) {
  const { t } = useTranslation('customers')
  const { data: groups = [] } = useLaborPriceGroups(enabled)

  return (
    <FormField
      control={control}
      name="labor_price_group_id"
      render={({ field }) => {
        const offered = offeredPriceGroups(groups, field.value)
        return (
          <FormItem>
            <FormLabel>{t('dialog.priceGroup.label')}</FormLabel>
            <Select
              value={field.value ?? NONE}
              onValueChange={(next) => field.onChange(next === NONE ? null : next)}
            >
              <FormControl>
                <SelectTrigger data-testid="customer-price-group-select">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value={NONE}>{t('dialog.priceGroup.none')}</SelectItem>
                {offered.map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {`${group.code} · ${group.name} · ${formatCurrency(group.hourly_rate)}`}
                    {group.is_active ? '' : ` · ${t('dialog.priceGroup.inactiveSuffix')}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormItem>
        )
      }}
    />
  )
}
