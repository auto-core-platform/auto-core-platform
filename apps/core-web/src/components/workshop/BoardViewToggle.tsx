import { useTranslation } from 'react-i18next'
import { Wrench, Construction, Columns3 } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export type BoardViewMode = 'mechanic' | 'bay' | 'status'

const DEFAULT_MODES: readonly BoardViewMode[] = ['mechanic', 'bay', 'status']

const MODE_ICONS = {
  mechanic: Wrench,
  bay: Construction,
  status: Columns3,
} as const

interface BoardViewToggleProps {
  value: BoardViewMode
  onChange: (mode: BoardViewMode) => void
  /** The options to offer, in display order; the board offers all three. */
  modes?: readonly BoardViewMode[]
}

export function BoardViewToggle({ value, onChange, modes = DEFAULT_MODES }: BoardViewToggleProps) {
  const { t } = useTranslation('workshop')
  const labels = {
    mechanic: t('board.viewMode.byMechanic'),
    bay: t('board.viewMode.byBay'),
    status: t('board.viewMode.byStatus'),
  }
  // The options wrap so a 320px reflow does not scroll the page.
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(val) => {
        const next = modes.find((mode) => mode === val)
        if (next) onChange(next)
      }}
      className="flex max-w-full flex-wrap rounded-md border border-border bg-card p-0.5"
    >
      {modes.map((mode) => {
        const Icon = MODE_ICONS[mode]
        return (
          <ToggleGroupItem
            key={mode}
            value={mode}
            className="gap-1.5 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background max-sm:min-h-11 max-sm:px-2"
          >
            <Icon className="h-3.5 w-3.5" />
            {labels[mode]}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}
