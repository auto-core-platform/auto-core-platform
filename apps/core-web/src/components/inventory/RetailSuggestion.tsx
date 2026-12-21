import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useRetailSuggestion } from '@/api/margin-rules'
import { Button } from '@/components/ui/button'
import { parseEuroInput } from '@/lib/euro-input'
import { formatCurrency } from '@/lib/format'

const DEBOUNCE_MS = 300

/** Value settled after a short pause so the rule lookup runs once per entry. */
export function useDebouncedValue<T>(value: T): T {
  const [settled, setSettled] = React.useState<T>(value)
  React.useEffect(() => {
    const timer = setTimeout(() => setSettled(value), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [value])
  return settled
}

/** Cost typed by the user (euro text), settled after a short pause. */
export function useDebouncedCost(costText: string): number | null {
  return useDebouncedValue(parseEuroInput(costText))
}

type RetailSuggestionProps = {
  costText: string
  brandId?: number | null
  /** Existing item: the server takes its revenue group, like the price list import. */
  itemId?: string
  /** Revenue group chosen in the form; wins over the item's stored one. */
  revenueGroupId?: number | null
  /** Retail price currently entered; the hint hides when it already equals the suggestion. */
  currentRetail: number | null
  onApply: (price: number) => void
}

/** Retail price from the first matching margin rule for the entered cost, applied with one click. */
export function RetailSuggestion({ costText, brandId, itemId, revenueGroupId, currentRetail, onApply }: RetailSuggestionProps) {
  const { t } = useTranslation('inventory')
  const cost = useDebouncedCost(costText)
  const { data } = useRetailSuggestion({ cost, brandId, itemId, revenueGroupId })
  const price = data?.retail_price
  if (cost === null || price == null || price === currentRetail) return null
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm"
      data-testid="retail-suggestion"
    >
      <span>{t('retailSuggestion.text', { rule: data?.rule_name ?? '', price: formatCurrency(price) })}</span>
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => onApply(price)}>
        {t('retailSuggestion.apply')}
      </Button>
    </div>
  )
}
