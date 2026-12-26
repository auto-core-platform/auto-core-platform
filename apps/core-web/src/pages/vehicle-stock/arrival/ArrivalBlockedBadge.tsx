import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'

export function NotDeliverableBadge() {
  const { t } = useTranslation('vehicleStock')
  return <Badge variant="destructive">{t('arrival.notDeliverable')}</Badge>
}
