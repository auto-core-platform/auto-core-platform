import type { CSSProperties } from 'react'
import { CalendarClock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { components } from '@/api/generated/openapi'
import { onlineRequestHref } from '@/features/workshop/online-request-conflict'
import { formatTimeInZone } from '@/lib/format'

/** Time a verified online request holds, drawn in the grid at its bay (AUT-3812). Dashed: it is not an order yet. */
export function PlannerOnlineRequestBlock({
  request,
  timezone,
  className = '',
  style,
}: {
  request: components['schemas']['PlannerOnlineRequestDto']
  timezone: string
  className?: string
  style?: CSSProperties
}) {
  const { t } = useTranslation('workshop')
  const label = t('planner.onlineRequest.label', { name: request.customerName })
  const time = `${formatTimeInZone(request.start, timezone)}–${formatTimeInZone(request.end, timezone)}`

  return (
    <Link
      to={onlineRequestHref(request.requestId)}
      data-testid={`planner-online-request-${request.requestId}`}
      title={`${label}, ${time}`}
      style={style}
      className={`pointer-events-auto flex min-h-11 min-w-0 flex-col gap-0.5 overflow-hidden rounded-md border-2 border-dashed border-muted-foreground bg-muted px-2 py-1 text-xs text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    >
      <span className="flex items-start gap-1 font-medium">
        <CalendarClock className="mt-0.5 size-3 shrink-0" aria-hidden />
        <span className="line-clamp-3 break-words">{label}</span>
      </span>
      <span className="text-muted-foreground">{time}</span>
    </Link>
  )
}
