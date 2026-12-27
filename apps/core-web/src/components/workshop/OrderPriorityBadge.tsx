import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

/** AUT-3195: "Dringend" / "Hoch" as text; normal or unset priority shows nothing. */
export function OrderPriorityBadge({ priority }: { priority?: 'NORMAL' | 'HIGH' | 'URGENT' | null }) {
  const { t } = useTranslation('workshop')
  if (priority === 'URGENT') return <Badge variant="destructive">{t('orderPriorityBadge.URGENT')}</Badge>
  if (priority === 'HIGH') return <Badge variant="outline">{t('orderPriorityBadge.HIGH')}</Badge>
  return null
}
