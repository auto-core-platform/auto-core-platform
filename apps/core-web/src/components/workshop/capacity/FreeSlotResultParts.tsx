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

type FreeSlot = FreeSlotsResult['slots'][number]

/** One proposal as a link to the prefilled planner sheet. */
export function FreeSlotLink({ slot, timezone }: { slot: FreeSlot; timezone: string }) {
  const { t } = useTranslation('workshop')
  const span = formatMultiDayParts(slot, timezone)
  const parts = formatSlotParts(slot, timezone)
  return (
    <li>
      <Link
        to={buildSlotCreateHref(slot, timezone)}
        className="flex h-full min-h-11 flex-col justify-center rounded-md border px-3 py-2 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="font-medium">
          {span ? t('capacity.slots.span', span) : `${parts.day} · ${parts.time}`}
        </span>
        <span className="text-muted-foreground">{slot.bayName}</span>
      </Link>
    </li>
  )
}

/** Why there is no single-day slot; without a multi-day proposal it offers to plan one by hand. */
export function LongWorkNotice({ workdayMinutes, bayId, found }: { workdayMinutes: number; bayId?: string; found: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-sm">
      <p className="text-muted-foreground">
        {t('capacity.slots.longerThanDay', { hours: formatHours(workdayMinutes / 60) })}
      </p>
      {found ? null : (
        <Link to={buildMultiDayPlanHref(bayId)} className="inline-flex min-h-11 items-center font-medium underline">
          {t('capacity.slots.planMultiDay')}
        </Link>
      )}
    </div>
  )
}
