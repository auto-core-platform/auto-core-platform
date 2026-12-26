import { useTranslation } from 'react-i18next'
import type { Control } from 'react-hook-form'

import { usePartsPriceGroups, type PartsPriceGroup } from '@/api/parts-pricing'
import type { Customer } from '@/api/types'
import { Checkbox } from '@/components/ui/checkbox'
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const NONE = 'none'
/** A new customer without a choice: the server gives the default group. */
const AUTOMATIC = 'automatic'

/** The groups the select offers: every active one, plus the customer's current group even when deactivated. */
export function offeredPartsGroups(groups: readonly PartsPriceGroup[], currentId: string | null | undefined) {
  return groups.filter((group) => group.is_active || group.id === currentId)
}

function selectValue(value: string | null | undefined, isNew: boolean) {
  if (value) return value
  return value === undefined && isNew ? AUTOMATIC : NONE
}

/** The stored value of a choice: null = no group, undefined = let the server choose. */
function fieldValue(choice: string) {
  if (choice === NONE) return null
  return choice === AUTOMATIC ? undefined : choice
}

/** Parts price group of the customer and whether their documents print the parts discount (AUT-4354). */
export function CustomerPartsPricingFields({
  control,
  enabled,
  isNew,
}: {
  control: Control<Partial<Customer>>
  enabled: boolean
  isNew: boolean
}) {
  const { t } = useTranslation('customers')
  const { data: groups = [] } = usePartsPriceGroups(enabled)

  return (
    <>
      <FormField
        control={control}
        name="parts_price_group_id"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('dialog.partsPriceGroup.label')}</FormLabel>
            <Select
              value={selectValue(field.value, isNew)}
              onValueChange={(next) => field.onChange(fieldValue(next))}
            >
              <FormControl>
                <SelectTrigger data-testid="customer-parts-price-group-select">
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {isNew ? <SelectItem value={AUTOMATIC}>{t('dialog.partsPriceGroup.automatic')}</SelectItem> : null}
                <SelectItem value={NONE}>{t('dialog.partsPriceGroup.none')}</SelectItem>
                {offeredPartsGroups(groups, field.value).map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {`${group.code} · ${group.name}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="show_parts_discount"
        render={({ field }) => (
          <FormItem className="flex min-h-11 flex-row items-center gap-2 space-y-0">
            <FormControl>
              <Checkbox checked={field.value ?? true} onCheckedChange={(checked) => field.onChange(checked === true)} />
            </FormControl>
            <FormLabel>{t('dialog.partsPriceGroup.showDiscount')}</FormLabel>
          </FormItem>
        )}
      />
    </>
  )
}
