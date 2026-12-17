import { useCallback, useMemo, useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocations, type StorageLocation } from '@/api/locations'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { buildLocationRootOptions } from './location-root-options'
import { formatLocationLabel } from '@/lib/location-label'

type Props = {
  id: string
  placeholder: string
  value: string
  onChange: (id: string) => void
  locations: StorageLocation[]
  accept: (location: StorageLocation) => boolean
}

/** Searchable, indented location tree for the stocktake root; locations without stock are greyed out and not selectable. */
export function LocationRootPicker({ id, placeholder, value, onChange, locations, accept }: Props) {
  const { t } = useTranslation('inventory')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const options = useMemo(() => buildLocationRootOptions(locations, accept, query), [locations, accept, query])
  const selected = locations.find((location) => location.id === value)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="min-h-11 w-full min-w-0 justify-between font-normal sm:min-h-9">
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? formatLocationLabel(selected.code, selected.name) : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(24rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t('inventoryCounts.create.rootSearch')} />
          <CommandList>
            <CommandEmpty>{t('inventoryCounts.create.rootEmpty')}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  disabled={option.empty}
                  className="min-h-11 sm:min-h-0"
                  style={{ paddingLeft: `${0.5 + option.depth * 1.25}rem` }}
                  onSelect={() => {
                    onChange(option.id)
                    setOpen(false)
                  }}
                >
                  <Check className={cn('h-4 w-4 shrink-0', option.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{formatLocationLabel(option.code, option.name)}</span>
                  {option.positions !== null ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {option.empty ? t('inventoryCounts.create.noStock') : t('inventoryCounts.create.positions', { count: option.positions })}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

type RootFieldProps = { scope: string; open: boolean; value: string; onChange: (id: string) => void }

/** The "Lager" / "Lagerplatz" field of the create dialog; renders nothing for scopes without a root location. */
export function RootLocationField({ scope, open, value, onChange }: RootFieldProps) {
  const { t } = useTranslation('inventory')
  const isWarehouse = scope === 'WAREHOUSE'
  const needsRoot = isWarehouse || scope === 'LOCATION_SUBTREE'
  const { data: locations = [] } = useLocations({ enabled: open && needsRoot })
  const accept = useCallback((location: StorageLocation) => !isWarehouse || location.type === 'warehouse', [isWarehouse])
  if (!needsRoot) return null
  const kind = isWarehouse ? 'warehouse' : 'location'
  return (
    <div className="space-y-2">
      <Label htmlFor="inventory-count-root">{t(`inventoryCounts.create.${kind}`)}</Label>
      <LocationRootPicker
        id="inventory-count-root"
        placeholder={t(isWarehouse ? 'inventoryCounts.create.pickWarehouse' : 'inventoryCounts.create.pickLocation')}
        value={value}
        onChange={onChange}
        locations={locations}
        accept={accept}
      />
    </div>
  )
}
