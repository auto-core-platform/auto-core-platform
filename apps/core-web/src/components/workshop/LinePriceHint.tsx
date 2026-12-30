import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { WARNING } from '@/components/status/status-class-map'
import { isPackageTextLine } from '@/lib/package-text-line'

type PriceHintLine = Parameters<typeof isPackageTextLine>[0] & { unitPrice: number; belowCost?: boolean; isFreeOfCharge?: boolean }

/** A line that would be billed for nothing without anybody having said so. */
export function hasNoPrice(line: PriceHintLine): boolean {
  return line.unitPrice === 0 && !line.isFreeOfCharge && !isPackageTextLine(line)
}

/** AUT-4066: a line without a price, or priced under its purchase price (which is never shown here). */
export function LinePriceHint({ line }: { line: PriceHintLine }) {
  const { t } = useTranslation('workshop')
  const noPrice = hasNoPrice(line)
  // A line given away is meant to be under its purchase price.
  if (line.isFreeOfCharge || (!noPrice && !line.belowCost)) return null
  const label = noPrice ? t('taskLineEditor.noPrice') : t('taskLineEditor.belowCost')
  return <StatusBadge status='PRICE_HINT' label={label} className={WARNING} />
}
