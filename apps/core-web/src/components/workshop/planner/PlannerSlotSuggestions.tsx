import { useTranslation } from 'react-i18next'
import { useWorkshopFreeSlots, type FreeSlotSearch, type FreeSlotsResult } from '@/api/workshop-free-slots'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { formatMultiDayParts, formatSlotParts } from '@/features/workshop/planner/free-slots'

type PlannerFreeSlot = FreeSlotsResult['slots'][number]

type PlannerSlotSuggestionsProps = {
  /** Null until a duration is chosen: nothing shows then. */
  search: FreeSlotSearch | null
  selected: { bayId: string; startAt: string }
  onSelect: (slot: PlannerFreeSlot) => void
}

function slotText(slot: PlannerFreeSlot, timezone: string): string {
  const range = formatMultiDayParts(slot, timezone)
  if (range) return `${range.from} – ${range.to}`
  const { day, time } = formatSlotParts(slot, timezone)
  return `${day} · ${time}`
}

/** The next free times of the chosen duration; one tap fills bay, date and time. */
export function PlannerSlotSuggestions({ search, selected, onSelect }: PlannerSlotSuggestionsProps) {
  const { t } = useTranslation('workshop')
  const { data, isError, isFetching, refetch } = useWorkshopFreeSlots(search)
  if (!search) return null

  const note = (text: string) => <p className="text-sm text-muted-foreground" role="status">{text}</p>

  const content = () => {
    if (isError) {
      return (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-destructive">{t('planner.createSheet.suggestions.error')}</p>
          <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={isFetching}
            data-action-exempt="ui-state" onClick={() => void refetch()}>
            {t('planner.createSheet.suggestions.retry')}
          </Button>
        </div>
      )
    }
    if (!data) return note(t('planner.createSheet.suggestions.loading'))
    if (data.slots.length === 0) return note(t('planner.createSheet.suggestions.empty'))
    return (
      <div className="grid gap-2">
        {data.slots.map((slot) => {
          const active = slot.bayId === selected.bayId && Date.parse(slot.startAt) === Date.parse(selected.startAt)
          return (
            <Button
              key={`${slot.bayId}-${slot.startAt}`}
              type="button"
              variant={active ? 'default' : 'outline'}
              aria-pressed={active}
              className="h-auto min-h-11 flex-wrap justify-between gap-x-3 whitespace-normal text-left"
              data-action-exempt="ui-state"
              onClick={() => onSelect(slot)}
            >
              <span>{slotText(slot, data.timezone)}</span>
              <span>{slot.bayName}</span>
            </Button>
          )
        })}
      </div>
    )
  }

  return (
    <div className="space-y-2" role="group" aria-labelledby="planner-suggestions-label" data-testid="planner-slot-suggestions">
      <Label id="planner-suggestions-label">{t('planner.createSheet.suggestions.title')}</Label>
      {content()}
    </div>
  )
}
