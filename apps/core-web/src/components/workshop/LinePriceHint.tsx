import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { WARNING } from '@/components/status/status-class-map'

/** AUT-4066: a line without a price, or priced under its purchase price (which is never shown here). */
export function LinePriceHint({ unitPrice, belowCost }: { unitPrice: number; belowCost?: boolean }) {
  const { t } = useTranslation('workshop')
  if (unitPrice !== 0 && !belowCost) return null
  const label = unitPrice === 0 ? t('taskLineEditor.noPrice') : t('taskLineEditor.belowCost')
  return <StatusBadge status='PRICE_HINT' label={label} className={WARNING} />
}
