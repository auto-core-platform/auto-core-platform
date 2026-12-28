import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { FreeSlotsResult } from '@/api/workshop-free-slots'
import {
  buildMultiDayPlanHref,
  buildSlotCreateHref,
  formatMultiDayParts,
  formatSlotParts,
} from '@/features/workshop/planner/free-slots'
import { formatHours } from '@/lib/format'
import { cn } from '@/lib/utils'

type FreeSlot = FreeSlotsResult['slots'][number]

const SLOT_CLASS = 'flex h-full min-h-11 flex-col justify-center rounded-md border px-3 py-2 text-sm'

/** A slot of an outdated search is greyed out and no link, so it cannot book the old time. */
function SlotCard({ href, stale, children }: { href: string; stale: boolean; children: ReactNode }) {
  if (stale) {
    return (
      <div aria-disabled="true" className={cn(SLOT_CLASS, 'cursor-not-allowed opacity-50')}>
        {children}
      </div>
    )
  }
  return (
    <Link
      to={href}
      className={cn(SLOT_CLASS, 'hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring')}
    >
      {children}
    </Link>
  )
}

/** One proposal as a link to the prefilled planner sheet. */
export function FreeSlotLink({ slot, timezone, stale }: { slot: FreeSlot; timezone: string; stale: boolean }) {
  const { t } = useTranslation('workshop')
  const span = formatMultiDayParts(slot, timezone)
  const parts = formatSlotParts(slot, timezone)
  return (
    <li>
      <SlotCard href={buildSlotCreateHref(slot, timezone)} stale={stale}>
        <span className="font-medium">
          {span ? t('capacity.slots.span', span) : `${parts.day} · ${parts.time}`}
        </span>
        <span className="text-muted-foreground">{slot.bayName}</span>
      </SlotCard>
    </li>
  )
}

/** Why there is no single-day slot; `offerPlanning` adds the way to plan a multi-day appointment by hand. */
export function LongWorkNotice({ workdayMinutes, bayId, offerPlanning }: { workdayMinutes: number; bayId?: string; offerPlanning: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-sm">
      <p className="text-muted-foreground">
        {t('capacity.slots.longerThanDay', { hours: formatHours(workdayMinutes / 60) })}
      </p>
      {offerPlanning ? (
        <Link to={buildMultiDayPlanHref(bayId)} className="inline-flex min-h-11 items-center font-medium underline">
          {t('capacity.slots.planMultiDay')}
        </Link>
      ) : null}
    </div>
  )
}
