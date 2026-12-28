import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useWorkshopFreeSlots, type FreeSlotSearch as SlotSearch } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatHours } from '@/lib/format'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import {
  hoursToMinutes,
  SLOT_SEARCH_DEFAULT_HOURS,
  SLOT_SEARCH_MAX_HOURS,
  SLOT_SEARCH_MIN_HOURS,
} from '@/features/workshop/planner/free-slots'
import { FreeSlotLink, LongWorkNotice } from './FreeSlotResultParts'
import { useLiveSlotSearch } from '@/features/workshop/planner/useLiveSlotSearch'
import { bookablePlannerBays, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'

/** `?action=find-slot&hours=3`: the target of the Cmd+K command "Freier Termin 3 h". */
export const FREE_SLOT_SEARCH_ACTION_ID = 'find-slot'
const ANY_BAY = 'all'

type FreeSlotSearchProps = { bays: PlannerBayLike[] }

function toSlotSearch(hours: string, fromDate: string, bayId: string): SlotSearch | null {
  const durationMinutes = hoursToMinutes(hours)
  if (durationMinutes === null) return null
  return { durationMinutes, fromDate: fromDate || undefined, bayId: bayId === ANY_BAY ? undefined : bayId, multiDay: true }
}

function FreeSlotResults({ search, stale }: { search: SlotSearch; stale: boolean }) {
  const { t } = useTranslation('workshop')
  const slots = useWorkshopFreeSlots(search)

  if (slots.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('capacity.slots.error')}
      </p>
    )
  }
  if (!slots.data) {
    return <Skeleton className="h-24 w-full rounded-md" />
  }
  const { durationMinutes, workdayMinutes, timezone } = slots.data
  const found = slots.data.slots
  const longerThanDay = workdayMinutes > 0 && durationMinutes > workdayMinutes
  return (
    <>
      {longerThanDay ? (
        <LongWorkNotice workdayMinutes={workdayMinutes} bayId={search.bayId} offerPlanning={found.length === 0 && !stale} />
      ) : null}
      {found.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" data-testid="free-slot-results" aria-busy={stale}>
          {found.map((slot) => (
            <FreeSlotLink key={`${slot.bayId}-${slot.startAt}`} slot={slot} timezone={timezone} stale={stale} />
          ))}
        </ul>
      ) : null}
      {found.length === 0 && !longerThanDay ? (
        <p className="text-sm text-muted-foreground">{t('capacity.slots.empty')}</p>
      ) : null}
    </>
  )
}

export function FreeSlotSearch({ bays }: FreeSlotSearchProps) {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const [hours, setHours] = React.useState(String(SLOT_SEARCH_DEFAULT_HOURS))
  const [fromDate, setFromDate] = React.useState('')
  const [bayId, setBayId] = React.useState(ANY_BAY)
  const [dateUnread, setDateUnread] = React.useState(false)
  const { search, stale, invalid, apply } = useLiveSlotSearch(toSlotSearch(hours, fromDate, bayId), dateUnread)

  const run = React.useCallback(
    (hoursInput: string) => apply(toSlotSearch(hoursInput, fromDate, bayId)),
    [apply, fromDate, bayId],
  )

  // The hook re-runs its effect when the callback changes, so the callback must stay stable.
  const hoursParam = searchParams.get('hours')
  const onActionLink = React.useCallback(() => {
    const fromUrl = hoursParam ?? String(SLOT_SEARCH_DEFAULT_HOURS)
    setHours(fromUrl)
    run(fromUrl)
  }, [hoursParam, run])
  useActionParamOpen(FREE_SLOT_SEARCH_ACTION_ID, onActionLink)

  return (
    <section aria-labelledby="free-slot-search-title" className="space-y-3 rounded-xl border p-4">
      <h2 id="free-slot-search-title" className="text-base font-semibold">
        {t('capacity.slots.title')}
      </h2>
      <form
        noValidate
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          run(hours)
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="free-slot-hours">{t('capacity.slots.hours')}</Label>
          <Input
            id="free-slot-hours"
            type="number"
            step={SLOT_SEARCH_MIN_HOURS}
            min={SLOT_SEARCH_MIN_HOURS}
            max={SLOT_SEARCH_MAX_HOURS}
            className="w-28"
            value={hours}
            aria-invalid={invalid}
            onChange={(event) => setHours(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="free-slot-bay">{t('capacity.slots.bay')}</Label>
          <Select value={bayId} onValueChange={setBayId}>
            <SelectTrigger id="free-slot-bay" className="w-44 max-md:min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_BAY}>{t('capacity.slots.anyBay')}</SelectItem>
              {bookablePlannerBays(bays).map((bay) => (
                <SelectItem key={bay.id} value={bay.id}>
                  {bay.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="free-slot-from">{t('capacity.slots.from')}</Label>
          <div className="w-44">
            <DateField id="free-slot-from" value={fromDate} onChange={setFromDate} onInvalidChange={setDateUnread} />
          </div>
        </div>
        <Button type="submit" className="max-md:min-h-11">
          {t('capacity.slots.search')}
        </Button>
      </form>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t('capacity.slots.invalidHours', { min: formatHours(SLOT_SEARCH_MIN_HOURS, ''), max: formatHours(SLOT_SEARCH_MAX_HOURS, '') })}
        </p>
      ) : null}
      {search ? <FreeSlotResults search={search} stale={stale} /> : null}
    </section>
  )
}
