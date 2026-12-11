import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PlannerRowMode } from '@/features/workshop/planner/planner-view-mode'

const ITEM_CLASS =
  'max-sm:min-h-11 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background'

export function PlannerRowModeToggle({ value, onChange }: { value: PlannerRowMode; onChange: (mode: PlannerRowMode) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type="single"
      value={value}
      aria-label={t('planner.rows.label')}
      onValueChange={(val) => {
        if (val === 'bay' || val === 'mechanic') onChange(val)
      }}
      className="rounded-md border border-border bg-card p-0.5"
    >
      <ToggleGroupItem value="bay" className={ITEM_CLASS}>
        {t('planner.rows.bay')}
      </ToggleGroupItem>
      <ToggleGroupItem value="mechanic" className={ITEM_CLASS}>
        {t('planner.rows.mechanic')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
