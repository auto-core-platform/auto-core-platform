import { useTranslation } from 'react-i18next'
import { useAvailableStandardFees, type AvailableStandardFee } from '@/api/standard-fees'
import { Badge } from '@/components/ui/badge'

/** AUT-4070: the item number of every standard fee line; the server writes the same one. */
const STANDARD_FEE_ITEM_NO = 'GEB'
const NO_FEES: AvailableStandardFee[] = []

/** Fees whose name contains the search text (from 2 characters, like the catalog). */
export function matchStandardFees(query: string, fees: AvailableStandardFee[] | undefined): AvailableStandardFee[] {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2 || !fees) return NO_FEES
  return fees.filter((fee) => fee.name.toLowerCase().includes(needle))
}

/** Standard fees of the site that match the search text. */
export function useStandardFeeSuggestions(query: string, enabled: boolean): AvailableStandardFee[] {
  const searching = enabled && query.trim().length >= 2
  const { data } = useAvailableStandardFees(searching)
  return searching ? matchStandardFees(query, data) : NO_FEES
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

export function StandardFeeAutoBadge({ auto }: { auto?: boolean }) {
  const { t } = useTranslation('workshop')
  if (!auto) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {t('taskLineEditor.feeAuto')}
    </Badge>
  )
}
