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
  const { i18n } = useTranslation()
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
      <PopoverContent className="w-64">
        <FollowUpStandCell followUp={followUp} workOrder={null} />
      </PopoverContent>
    </Popover>
  )
}
