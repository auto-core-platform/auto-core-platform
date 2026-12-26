import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'

/** Marks a deactivated part (AUT-3143): "Auslaufteil" while stock is left, else "Stillgelegt". */
export function PartStatusBadge({ inactive, stock }: { inactive?: boolean; stock: number }) {
  const { t } = useTranslation('common')
  if (!inactive) return null
  return (
    <Badge variant="outline" className="w-fit shrink-0">
      {t(stock > 0 ? 'partStatus.discontinued' : 'partStatus.inactive')}
    </Badge>
  )
}
