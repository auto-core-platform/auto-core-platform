import { useTranslation } from 'react-i18next'
import { Wrench, Construction, Columns3 } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export type BoardViewMode = 'mechanic' | 'bay' | 'status'

interface BoardViewToggleProps {
  value: BoardViewMode
  onChange: (mode: BoardViewMode) => void
}

export function BoardViewToggle({ value, onChange }: BoardViewToggleProps) {
  const { t } = useTranslation('workshop')
  // The three options wrap so a 320px reflow does not scroll the page.
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(val) => {
        if (val === 'mechanic' || val === 'bay' || val === 'status') onChange(val)
      }}
      className="flex max-w-full flex-wrap rounded-md border border-border bg-card p-0.5"
    >
      <ToggleGroupItem
        value="mechanic"
        className="gap-1.5 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background max-sm:min-h-11 max-sm:px-2"
      >
        <Wrench className="h-3.5 w-3.5" />
        {t('board.viewMode.byMechanic')}
      </ToggleGroupItem>
      <ToggleGroupItem
        value="bay"
        className="gap-1.5 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background max-sm:min-h-11 max-sm:px-2"
      >
        <Construction className="h-3.5 w-3.5" />
        {t('board.viewMode.byBay')}
      </ToggleGroupItem>
      <ToggleGroupItem
        value="status"
        className="gap-1.5 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background max-sm:min-h-11 max-sm:px-2"
      >
        <Columns3 className="h-3.5 w-3.5" />
        {t('board.viewMode.byStatus')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
