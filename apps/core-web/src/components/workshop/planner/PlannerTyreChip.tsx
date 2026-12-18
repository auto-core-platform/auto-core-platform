import { Disc3 } from 'lucide-react'
import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { orderTyreSetsForDate, tyreSetShelf } from './planner-tyre-sets'

/** Stored-set shelf chip. It sits inside the draggable block, so it keeps its own pointer events. */
export function PlannerTyreChip({ booking }: { booking: PlannerBooking }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const [first, ...rest] = orderTyreSetsForDate(booking.tyreSets ?? [], booking.scheduledStartAt)
  const shelf = first ? tyreSetShelf(first) : null
  if (!first || !shelf) return null

  const more = rest.length > 0 ? t('planner.tyre.more', { count: rest.length }) : ''
  const hint = [t('planner.tyre.shelf', { shelf }), more].filter(Boolean).join(', ')
  const open = () => navigate(APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', first.id))
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()

  return (
    <span
      role="link"
      tabIndex={0}
      aria-label={[t('planner.tyre.open', { label: first.label }), hint].join(', ')}
      title={hint}
      data-testid={`planner-tyre-chip-${booking.orderId}`}
      className="relative flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded border bg-muted px-1 text-xs leading-5 before:absolute before:-inset-y-3 before:inset-x-0 before:content-['']"
      onPointerDown={stop}
      onClick={(event) => {
        stop(event)
        open()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        stop(event)
        open()
      }}
    >
      <Disc3 className={`size-3 shrink-0 ${rest.length > 0 ? '' : 'max-sm:hidden'}`} aria-hidden="true" />
      <span className="truncate">{shelf}</span>
      {first.worstStatus === 'URGENT' && (
        <span className="shrink-0 font-medium text-destructive">{t('planner.tyre.urgent')}</span>
      )}
      {rest.length > 0 && <span className="shrink-0 text-muted-foreground">+{rest.length}</span>}
    </span>
  )
}
