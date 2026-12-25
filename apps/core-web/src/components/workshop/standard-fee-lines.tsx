import { useTranslation } from 'react-i18next'
import { useAvailableStandardFees, type AvailableStandardFee } from '@/api/standard-fees'
import { Badge } from '@/components/ui/badge'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import { formatCurrency } from '@/lib/utils'

/** AUT-4070: the item number of every standard fee line; the server writes the same one. */
const STANDARD_FEE_ITEM_NO = 'GEB'
const NO_FEES: AvailableStandardFee[] = []

/** Standard fees of the site whose name contains the search text (from 2 characters, like the catalog). */
export function useStandardFeeSuggestions(query: string, enabled: boolean): AvailableStandardFee[] {
  const needle = query.trim().toLowerCase()
  const searching = enabled && needle.length >= 2
  const { data } = useAvailableStandardFees(searching)
  if (!searching || !data) return NO_FEES
  return data.filter((fee) => fee.name.toLowerCase().includes(needle))
}

export function standardFeeDraft(fee: AvailableStandardFee) {
  return {
    type: 'FEE' as const,
    itemNo: STANDARD_FEE_ITEM_NO,
    description: fee.name,
    unitPrice: fee.netPrice,
    label: fee.name,
    standardFeeId: fee.id,
    taxRate: fee.taxRate,
  }
}

/** What a picked fee adds to the new line; nothing for every other line. */
export function standardFeeLineFields(draft: { standardFeeId?: string; taxRate?: number }) {
  return draft.standardFeeId ? { standardFeeId: draft.standardFeeId, taxRate: draft.taxRate } : {}
}

export function StandardFeeGroup({
  items,
  onSelect,
}: {
  items: AvailableStandardFee[]
  onSelect: (fee: AvailableStandardFee) => void
}) {
  const { t } = useTranslation('workshop')
  if (items.length === 0) return null
  return (
    <CommandGroup heading={t('taskLineEditor.feeGroup')}>
      {items.map((fee) => (
        <CommandItem key={fee.id} value={`fee-${fee.id}`} className='min-h-11' onSelect={() => onSelect(fee)}>
          <div className='flex w-full min-w-0 items-center justify-between gap-2 text-xs'>
            <span className='min-w-0 truncate'>{fee.name}</span>
            <span className='shrink-0 text-muted-foreground'>{formatCurrency(fee.netPrice)}</span>
          </div>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}

export function StandardFeeAutoBadge({ auto }: { auto?: boolean }) {
  const { t } = useTranslation('workshop')
  if (!auto) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {t('taskLineEditor.feeAuto')}
    </Badge>
  )
}
