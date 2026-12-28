import { useTranslation } from 'react-i18next'

import { useFollowUpLabels } from '@/components/follow-up/follow-up-labels'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { EstimateListRow } from '@/features/actions/estimate-row-actions'
import { formatDayMonth, formatLocalDateInZone } from '@/lib/format'
import { FollowUpStandCell } from '@/pages/vehicles/gewaehrleistung-follow-up'

/** Follow-up in one line, "Erreicht · 20.12." (AUT-3900); tapping it opens the stand, who, the note and the day. */
export function EstimateFollowUpSummary({ followUp }: { followUp: EstimateListRow['follow_up'] }) {
  const { t, i18n } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  if (!followUp) return <StatusBadge status="OPEN" label={labels.stand('OPEN')} />
  const day = formatDayMonth(formatLocalDateInZone(new Date(followUp.created_at), 'Europe/Vienna'), i18n.language)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="link" size="sm" className="min-h-11 min-w-11 px-0 whitespace-nowrap">
          {labels.outcome(followUp.outcome)} · {day}
        </Button>
      </PopoverTrigger>
      {/* Keys stay in the popover: through the portal they would reach the row, which opens the order on Enter or Space. */}
      <PopoverContent className="w-64" aria-label={t('followUp.title')} onKeyDown={(event) => event.stopPropagation()}>
        <FollowUpStandCell followUp={followUp} workOrder={null} />
      </PopoverContent>
    </Popover>
  )
}
