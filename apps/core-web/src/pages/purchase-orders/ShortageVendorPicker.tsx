import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { carriesAllBrands, type VendorChoice } from './shortage-groups'
import { useFittingVendors, type ShortageVendor } from './use-shortage-vendor'

function VendorOption({ vendor, supplier, onPicked }: { vendor: VendorChoice; supplier: ShortageVendor; onPicked: () => void }) {
  return (
    <CommandItem
      value={vendor.id}
      className="min-h-11"
      onSelect={() => {
        supplier.choose(vendor)
        onPicked()
      }}
    >
      <Check aria-hidden="true" className={supplier.vendor?.id === vendor.id ? 'mr-2 h-4 w-4 opacity-100' : 'mr-2 h-4 w-4 opacity-0'} />
      {vendor.name}
    </CommandItem>
  )
}

/** Fitting vendors first; the others can be chosen too and are confirmed when ordering (AUT-4351). */
function VendorSearch({ supplier, onPicked }: { supplier: ShortageVendor; onPicked: () => void }) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const term = useDebouncedValue(search.trim(), 250)
  const found = useFittingVendors(supplier.brandIds, term)
  const all = useFittingVendors([], term)
  const others = all.matches.filter((vendor) => !carriesAllBrands(vendor.brandIds, supplier.brandIds))
  const option = (vendor: VendorChoice) => <VendorOption key={vendor.id} vendor={vendor} supplier={supplier} onPicked={onPicked} />
  return (
    <Command shouldFilter={false}>
      <CommandInput className="max-sm:h-11" aria-label={t('shortages.vendorSearch')} placeholder={t('shortages.vendorSearch')} value={search} onValueChange={setSearch} />
      <CommandList>
        {found.failed ? <p className="py-4 text-center text-sm text-destructive">{t('shortages.vendorLoadFailed')}</p> : null}
        {found.current && found.matches.length === 0 && others.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{t('shortages.vendorNoMatch')}</p>
        ) : null}
        {found.matches.map(option)}
        {others.length > 0 ? <CommandGroup heading={t('shortages.otherBrandVendors')}>{others.map(option)}</CommandGroup> : null}
      </CommandList>
    </Command>
  )
}

export function ShortageVendorPicker({
  supplier,
  id,
  emptyHint,
  required,
}: {
  supplier: ShortageVendor
  id: string
  /** The parts no vendor carries: shown under the picker, or instead of the "no vendor" line. */
  emptyHint?: string
  required?: boolean
}) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  // A preselected vendor is always shown, also before (or without) the list.
  if (!supplier.vendor) {
    // A failed refetch keeps the list that is already there.
    if (!supplier.loaded) return supplier.failed ? <p className="text-sm text-destructive">{t('shortages.vendorLoadFailed')}</p> : null
    if (!supplier.hasVendors) return <p className="text-sm text-destructive" data-testid="no-vendor-hint">{emptyHint ?? t('shortages.noVendors')}</p>
  }
  return (
    <div className="grid gap-1 max-sm:w-full">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{t('columns.vendor')}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" role="combobox" aria-required={required} aria-expanded={open} className="w-full justify-between sm:w-64 max-sm:min-h-11">
            <span className="truncate">{supplier.vendor?.name ?? t('shortages.vendorPlaceholder')}</span>
            <ChevronsUpDown aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[300px] p-0">
          <VendorSearch supplier={supplier} onPicked={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
      {emptyHint ? <p className="text-sm text-warning sm:max-w-64" data-testid="no-vendor-hint">{emptyHint}</p> : null}
    </div>
  )
}
