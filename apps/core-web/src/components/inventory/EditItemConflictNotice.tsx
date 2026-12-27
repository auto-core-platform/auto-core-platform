import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { InventoryItemDetail } from '@/api/inventory'
import type { useRevenueGroups } from '@/api/useFinance'
import { formatCurrency } from '@/lib/format'
import { INVENTORY_UNITS } from '@/lib/inventory-unit'
import type { EditItemField } from './edit-item-values'
import { formatQuantityInput } from '@/lib/format'
import { formatUnitPrice } from '@/lib/unit-price'

/** Says the item was changed meanwhile and names the current value of every field the next save overwrites. */
export function EditItemConflictNotice({
  current,
  overwrites,
  groups,
}: {
  current: InventoryItemDetail
  overwrites: EditItemField[]
  groups: ReturnType<typeof useRevenueGroups>['data']
}) {
  const { t } = useTranslation('inventory')
  // The dialog body scrolls on a phone and the save button sits at its end: bring the message into view.
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => ref.current?.scrollIntoView?.({ block: 'nearest' }), [current.revision])
  const knownUnit = INVENTORY_UNITS.find((unit) => unit === current.unit)
  const shown: Record<EditItemField, [label: string, value: string]> = {
    sku: [t('dialogs.editItem.sku'), current.sku],
    name: [t('dialogs.editItem.name'), current.name],
    brandId: [t('dialogs.editItem.brand'), current.brand_id ? current.brand : '–'],
    unit: [t('unit.label'), knownUnit ? t(`unit.option.${knownUnit}`) : current.unit],
    cost: [t('dialogs.editItem.costPrice'), formatUnitPrice(current.cost_price)],
    retail: [t('dialogs.editItem.retailPrice'), formatCurrency(current.price)],
    revenueGroupId: [
      t('revenueGroup.label'),
      current.revenue_group_id
        ? (groups?.find((group) => group.id === current.revenue_group_id)?.name ?? '–')
        : t('revenueGroup.none'),
    ],
    ean: [t('itemNumbers.ean'), current.ean ?? '–'],
    oemNumbers: [t('itemNumbers.oem'), current.oem_numbers?.join(', ') || '–'],
    oemDraft: [t('itemNumbers.oem'), current.oem_numbers?.join(', ') || '–'],
    successor: [t('itemNumbers.successor'), current.superseded_by?.sku ?? '–'],
    exchangePart: [t('coreParts.exchange'), current.is_exchange_part ? t('coreParts.yes') : t('coreParts.no')],
    coreCharge: [t('coreParts.charge'), current.core_charge_net ? formatCurrency(Number(current.core_charge_net)) : '–'],
    starterBattery: [t('coreParts.battery'), current.is_starter_battery ? t('coreParts.yes') : t('coreParts.no')],
    minStock: [t('stockLevel.minStock'), current.min_stock == null ? '–' : formatQuantityInput(current.min_stock)],
    refillTo: [t('stockLevel.refillTo'), current.refill_to == null ? '–' : formatQuantityInput(current.refill_to)],
  }
  return (
    <div ref={ref} role="alert" className="rounded-md border border-destructive/50 p-2 text-sm text-destructive">
      <p className="font-medium">{t('dialogs.editItem.changedElsewhere')}</p>
      {overwrites.map((field) => (
        <p key={field} className="break-words">
          {t('dialogs.editItem.currentValue', { field: shown[field][0], value: shown[field][1] })}
        </p>
      ))}
    </div>
  )
}
