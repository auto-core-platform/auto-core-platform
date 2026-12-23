import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'

type KpiPersonState = {
  mechanic_inactive: boolean
  mechanic_apprentice?: boolean
  mechanic_productive_percent?: number | null
}

/** Marks behind a person's name: inactive, apprentice (with share) and "not productive". */
export function KpiPersonBadges({ row }: { row: KpiPersonState }) {
  const { t } = useTranslation('reports')
  const percent = row.mechanic_productive_percent
  return (
    <>
      {row.mechanic_inactive && <Badge variant="secondary" className="ml-2">{t('workshopKpi.inactive')}</Badge>}
      {row.mechanic_apprentice && (
        <Badge variant="outline" className="ml-2">{t('workshopKpi.apprentice', { percent: percent ?? 0 })}</Badge>
      )}
      {!row.mechanic_apprentice && percent === 0 && (
        <Badge variant="outline" className="ml-2">{t('workshopKpi.notProductive')}</Badge>
      )}
    </>
  )
}
