import { CommandGroup, CommandItem } from '@/components/ui/command'
import type { PaletteContextActionSection } from './global-search-context-actions'

interface GlobalSearchContextActionGroupProps {
  section: PaletteContextActionSection
  onSelect: (action: PaletteContextActionSection['items'][number]) => void
}

export function GlobalSearchContextActionGroup({
  section,
  onSelect,
}: GlobalSearchContextActionGroupProps) {
  return (
    <CommandGroup heading={section.heading}>
      {section.items.map((action) => {
        const Icon = action.icon

        return (
          <CommandItem
            key={action.id}
            value={`${action.id} ${action.label}`}
            data-action-id={action.id}
            disabled={action.disabled}
            onSelect={() => {
              if (!action.disabled) onSelect(action)
            }}
          >
            {Icon ? <Icon aria-hidden="true" className="mr-2 h-4 w-4 shrink-0" /> : null}
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="line-clamp-2 break-words font-medium">{action.label}</span>
              <span className="line-clamp-2 break-words text-xs text-muted-foreground">{action.description}</span>
            </div>
          </CommandItem>
        )
      })}
    </CommandGroup>
  )
}
