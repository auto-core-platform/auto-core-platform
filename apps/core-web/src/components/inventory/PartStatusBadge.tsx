import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'

/**
 * Marks a deactivated part (AUT-3143): "Auslaufteil" while stock is left, else "Stillgelegt". The
 * server decides `discontinued`: it counts reserved stock and other sites, the row's quantity not.
 */
export function PartStatusBadge({ inactive, discontinued }: { inactive?: boolean; discontinued?: boolean }) {
  const { t } = useTranslation('common')
  if (!inactive) return null
  return (
    <Badge variant="outline" className="w-fit shrink-0">
      {t(discontinued ? 'partStatus.discontinued' : 'partStatus.inactive')}
    </Badge>
  )
}
