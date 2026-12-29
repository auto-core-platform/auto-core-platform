import { useTranslation } from 'react-i18next'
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
import { formatHours } from '@/lib/format'
import { ANY_BAY } from '@/features/workshop/planner/free-slot-url'
import { SLOT_SEARCH_MAX_HOURS, SLOT_SEARCH_MIN_HOURS } from '@/features/workshop/planner/free-slots'
import { bookablePlannerBays, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { useFreeSlotForm } from '@/features/workshop/planner/use-free-slot-form'
import { FreeSlotFilters } from './FreeSlotFilters'
import { FreeSlotResults } from './FreeSlotResults'

type FreeSlotSearchProps = { bays: PlannerBayLike[] }

export function FreeSlotSearch({ bays }: FreeSlotSearchProps) {
  const { t } = useTranslation('workshop')
  const bookableBays = bookablePlannerBays(bays)
  const { draft, search, stale, invalid, edit, submit, setDateUnread } = useFreeSlotForm(bookableBays.map((bay) => bay.id))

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
          submit()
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
            value={draft.hours}
            aria-invalid={invalid}
            onChange={(event) => edit({ hours: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="free-slot-bay">{t('capacity.slots.bay')}</Label>
          <Select value={draft.bayId} onValueChange={(bayId) => edit({ bayId })}>
            <SelectTrigger id="free-slot-bay" className="w-44 max-md:min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_BAY}>{t('capacity.slots.anyBay')}</SelectItem>
              {bookableBays.map((bay) => (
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
            <DateField id="free-slot-from" value={draft.fromDate} onChange={(fromDate) => edit({ fromDate })} onInvalidChange={setDateUnread} />
          </div>
        </div>
        <Button type="submit" className="max-md:min-h-11">
          {t('capacity.slots.search')}
        </Button>
      </form>
      <FreeSlotFilters draft={draft} onChange={edit} />
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t('capacity.slots.invalidHours', { min: formatHours(SLOT_SEARCH_MIN_HOURS, ''), max: formatHours(SLOT_SEARCH_MAX_HOURS, '') })}
        </p>
      ) : null}
      {search ? <FreeSlotResults search={search} stale={stale} /> : null}
    </section>
  )
}
