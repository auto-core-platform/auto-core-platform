import { CalendarClock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { components } from '@/api/generated/openapi'
import { plannerBayLabel, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { onlineRequestHref } from '@/features/workshop/online-request-conflict'
import { formatDateTime, formatTimeInZone } from '@/lib/format'

type PlannerOnlineRequest = components['schemas']['PlannerOnlineRequestDto']

type PlannerOnlineRequestBarProps = {
  requests: PlannerOnlineRequest[]
  bays: PlannerBayLike[]
  timezone: string
}

/** Bay times that a verified online request holds; the grid shows them as free otherwise (AUT-1895). */
export function PlannerOnlineRequestBar({ requests, bays, timezone }: PlannerOnlineRequestBarProps) {
  const { t } = useTranslation('workshop')
  if (requests.length === 0) return null

  return (
    <section
      data-testid="planner-online-requests"
      aria-label={t('planner.onlineRequest.region')}
      className="rounded-lg border bg-card px-3 py-2 text-sm"
    >
      <ul className="space-y-1">
        {requests.map((request) => {
          const bay = bays.find((candidate) => candidate.id === request.bayId)
          const end = formatTimeInZone(request.end, timezone)
          return (
            <li key={request.requestId} data-testid={`planner-online-request-${request.requestId}`}>
              <Link
                to={onlineRequestHref(request.requestId)}
                className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md hover:underline md:min-h-0"
              >
                <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="font-medium">
                  {t('planner.onlineRequest.label', { name: request.customerName })}
                </span>
                <span className="text-muted-foreground">
                  {bay ? `${plannerBayLabel(bay, t('planner.grid.inactiveBay'))} · ` : ''}
                  {formatDateTime(request.start, { timeZone: timezone })}–{end}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
