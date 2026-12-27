import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import type { UseFormReturn } from 'react-hook-form'

import type { PriceNoteProps } from '@/components/parts/PriceNote'
import { partsPricingKeys, resolvePartsPrices, type ResolvedPartsPrice } from '@/api/parts-pricing'
import type { SalesOrderForm, SalesOrderItemForm } from './sales-order-form'

/** A line not stored yet whose price is still the server's: picked from stock and not typed over. */
export function followsServerPrice(line: SalesOrderItemForm): boolean {
  const serverPriced = Boolean(line.price_source) && line.price_source !== 'MANUAL'
  return !line.order_item_id && Boolean(line.catalog_item_id) && serverPriced
}

export type StoredPriceReasons = ReadonlyMap<string, { groupCode: string; ruleName?: string | null }>

/** What the note under a line says: the stored group and rule of a saved line, else the resolved price of a new one. */
export function priceNoteFor(
  line: SalesOrderItemForm | undefined,
  prices: ReadonlyMap<string, ResolvedPartsPrice>,
  stored?: StoredPriceReasons,
): PriceNoteProps {
  if (!line || line.price_source === 'MANUAL') return {}
  if (line.order_item_id) return stored?.get(line.order_item_id) ?? {}
  const price = followsServerPrice(line) ? prices.get(line.catalog_item_id!) : undefined
  if (!price) return {}
  return {
    groupCode: price.price_group_code,
    ruleName: price.rule_name,
    belowCost: price.below_cost,
    noPrice: price.no_price,
  }
}

/** The form fields a resolved price changes; empty when the line already shows it. */
export function priceUpdates(line: SalesOrderItemForm, price: ResolvedPartsPrice) {
  const unitPrice = Number(price.unit_price)
  const discount = Number(price.discount_percent)
  const value = discount > 0 ? discount : ''
  const unchanged = Number(line.unit_price) === unitPrice && Number(line.line_discount_value ?? 0) === discount
  if (unchanged) return null
  return { unit_price: unitPrice, line_discount_type: 'PERCENTAGE' as const, line_discount_value: value }
}

/**
 * Puts the server's price on new part lines, also when the customer is chosen after the parts, and returns the
 * resolved prices by part id so the line can say where its price comes from.
 */
export function usePartLinePrices(form: UseFormReturn<SalesOrderForm>) {
  const customerId = form.watch('customer_id')
  const items = form.watch('items')
  const partIds = [...new Set(items.filter(followsServerPrice).map((line) => line.catalog_item_id!))].sort()
  const { data } = useQuery({
    queryKey: [...partsPricingKeys.all, 'resolve', customerId, partIds],
    enabled: partIds.length > 0,
    queryFn: () => resolvePartsPrices({ customer_id: customerId || null, part_ids: partIds }),
  })
  const prices = React.useMemo(() => new Map((data ?? []).map((price) => [price.catalog_item_id, price])), [data])

  React.useEffect(() => {
    if (prices.size === 0) return
    form.getValues('items').forEach((line, index) => {
      const price = followsServerPrice(line) ? prices.get(line.catalog_item_id!) : undefined
      const updates = price ? priceUpdates(line, price) : null
      if (!updates) return
      for (const [field, value] of Object.entries(updates)) {
        form.setValue(`items.${index}.${field as keyof typeof updates}`, value as never, { shouldDirty: true })
      }
    })
  }, [form, prices, items.length])

  return prices
}
