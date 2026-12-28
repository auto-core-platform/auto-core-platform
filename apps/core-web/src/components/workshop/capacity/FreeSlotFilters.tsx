import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { SlotDraft } from '@/features/workshop/planner/free-slot-url'

const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const
// Pressed chips look like the view toggle of this page: dark.
const PRESSED = 'data-[state=on]:bg-foreground data-[state=on]:text-background'

type FreeSlotFiltersProps = {
  draft: SlotDraft
  onChange: (patch: Partial<SlotDraft>) => void
}

/** Morning/afternoon and weekdays; nothing pressed means any. */
export function FreeSlotFilters({ draft, onChange }: FreeSlotFiltersProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label={t('capacity.slots.timeOfDay')}
        value={draft.timeOfDay}
        onValueChange={(value) => onChange({ timeOfDay: value as SlotDraft['timeOfDay'] })}
      >
        <ToggleGroupItem value="morning" className={PRESSED}>{t('capacity.slots.morning')}</ToggleGroupItem>
        <ToggleGroupItem value="afternoon" className={PRESSED}>{t('capacity.slots.afternoon')}</ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup
        type="multiple"
        variant="outline"
        // Seven 44px chips do not fit one phone row: four and three.
        className="grid grid-cols-4 sm:flex"
        aria-label={t('capacity.slots.weekdays')}
        value={draft.weekdays}
        onValueChange={(weekdays) => onChange({ weekdays })}
      >
        {WEEKDAYS.map((day) => (
          <ToggleGroupItem key={day} value={day} className={`min-w-11 ${PRESSED}`}>
            {t(`capacity.slots.weekday.${day}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
