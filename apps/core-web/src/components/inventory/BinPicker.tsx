import * as React from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { StorageLocation } from '@/api/locations'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { filterBinGroups, findBinByCode, groupBinsByWarehouse } from './bin-groups'
import { formatLocationLabel } from '@/lib/location-label'

type BinPickerProps = {
  id?: string
  ariaLabel: string
  placeholder: string
  value: string
  onChange: (id: string) => void
  locations: StorageLocation[]
  excludeId?: string
  /** When set, only these bins are offered (grouping still uses the full location tree). */
  includeIds?: ReadonlySet<string>
  /** Optional per-bin suffix shown after the label, e.g. the free quantity. */
  detailById?: Record<string, string>
}

/** Shared "choose bin": grouped by warehouse, shown as `Code — Name`, searchable by typing or scanning the code. */
export function BinPicker({ id, ariaLabel, placeholder, value, onChange, locations, excludeId, includeIds, detailById }: BinPickerProps) {
  const { t } = useTranslation('inventory')
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const groups = React.useMemo(
    () => groupBinsByWarehouse(locations, t('shared.binPicker.noWarehouse')),
    [locations, t],
  )
  const visible = React.useMemo(
    () =>
      filterBinGroups(groups, query)
        .map((group) => ({ ...group, bins: group.bins.filter((bin) => bin.id !== excludeId && (!includeIds || includeIds.has(bin.id))) }))
        .filter((group) => group.bins.length > 0),
    [groups, query, excludeId, includeIds],
  )
  const selected = groups.flatMap((group) => group.bins).find((bin) => bin.id === value)
  const labelOf = (bin: { id: string; code: string; name: string }) => {
    const base = formatLocationLabel(bin.code, bin.name)
    const detail = detailById?.[bin.id]
    return detail ? `${base} – ${detail}` : base
  }

  const pick = (binId: string) => {
    onChange(binId)
    setOpen(false)
    setQuery('')
  }
  // A scanned bin label ends with Enter: take that exact code, not the highlighted partial match.
  const pickScanned = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const scanned = event.key === 'Enter' ? findBinByCode(visible, query) : undefined
    if (!scanned) return
    event.preventDefault()
    pick(scanned.id)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className="min-h-11 w-full min-w-0 justify-between font-normal sm:min-h-9"
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? labelOf(selected) : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(24rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={pickScanned}
            placeholder={t('shared.binPicker.search')}
          />
          <CommandList>
            <CommandEmpty>{t('shared.binPicker.empty')}</CommandEmpty>
            {visible.map((group) => (
              <CommandGroup key={group.key} heading={group.label}>
                {group.bins.map((bin) => (
                  <CommandItem
                    key={bin.id}
                    value={bin.id}
                    className="min-h-11 sm:min-h-0"
                    onSelect={() => pick(bin.id)}
                  >
                    <Check className={cn('mr-2 h-4 w-4 shrink-0', bin.id === value ? 'opacity-100' : 'opacity-0')} />
                    <span className="truncate">{labelOf(bin)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
