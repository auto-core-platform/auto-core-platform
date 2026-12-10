import { useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useVehicles } from '@/api/vehicles'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { cn } from '@/lib/utils'

const SEARCH_DEBOUNCE_MS = 300

/** Searches the tenant's vehicles (plate, make, model, VIN) to replace the suggested vehicle. */
export function BookingVehiclePicker({
  selectedId,
  onPick,
}: {
  selectedId: string | null
  onPick: (vehicle: { id: string; label: string }) => void
}) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS)
  const { data, isLoading } = useVehicles(
    { page: 1, pageSize: 10, search: search || undefined, filters: [] },
    { enabled: open },
  )
  const vehicles = data?.data ?? []

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={t('bookingRequests.vehicleSearch')}
          className="min-h-11 w-full justify-between sm:min-h-9"
        >
          <span className="truncate">{t('bookingRequests.vehicleSearch')}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={input} onValueChange={setInput} placeholder={t('bookingRequests.vehicleSearchPlaceholder')} />
          <CommandList>
            <CommandEmpty>{isLoading ? t('bookingRequests.searchLoading') : t('bookingRequests.searchEmpty')}</CommandEmpty>
            <CommandGroup>
              {vehicles.map((vehicle) => {
                const label = [vehicle.plate, [vehicle.make, vehicle.model].filter(Boolean).join(' ')]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <CommandItem
                    key={vehicle.id}
                    value={vehicle.id}
                    className="min-h-11 sm:min-h-0"
                    onSelect={() => {
                      onPick({ id: vehicle.id, label: label || vehicle.id })
                      setOpen(false)
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', vehicle.id === selectedId ? 'opacity-100' : 'opacity-0')} />
                    <span className="truncate">{label || vehicle.id}</span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
