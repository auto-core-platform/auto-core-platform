import { useState } from 'react'
import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { canCreateVendor } from '@/features/actions/action-role-predicates'
import { useCreateVendor, useVendor, useVendors } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { selectableVendors } from '@/lib/selectable-vendors'
import { VendorDialog } from '@/pages/vendors/VendorDialog'
import type { VendorCreateRequest } from '@/pages/vendors/useVendorPendingCreate'

interface PurchaseVendorPickerProps {
  value: string
  onChange: (vendorId: string) => void
  disabled?: boolean
}

/** Vendors matching the typed text (server-side), so a vendor beyond the first page is found by typing (AUT-1711). */
function useVendorMatches(search: string, selectedId: string, enabled: boolean): Vendor[] {
  const { data } = useVendors(
    { page: 1, pageSize: 20, search: search || undefined, filters: [] },
    { enabled, includeInactive: true },
  )
  return selectableVendors(data?.data ?? [], selectedId)
}

export function PurchaseVendorPicker({ value, onChange, disabled }: PurchaseVendorPickerProps) {
  const { t } = useTranslation('vehicleStock')
  const mayCreate = canCreateVendor(useAccess())
  const [open, setOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim(), 250)
  const matches = useVendorMatches(debouncedSearch, value, open)
  const { data: selected } = useVendor(value)
  const createVendor = useCreateVendor()

  const handleCreate = (input: VendorCreateRequest) => {
    void createVendor.mutateAsync(input).then((created) => onChange(created.id))
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-label={t('purchase.vendor')}
            aria-expanded={open}
            disabled={disabled}
            className="w-full justify-between max-sm:min-h-11"
          >
            {selected?.name ?? t('purchase.selectVendor')}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0">
          <Command shouldFilter={false}>
            <CommandInput placeholder={t('purchase.vendorSearch')} value={search} onValueChange={setSearch} />
            <CommandList>
              {matches.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">{t('purchase.vendorEmpty')}</p>
              ) : null}
              <CommandGroup>
                {matches.map((vendor) => (
                  <CommandItem
                    key={vendor.id}
                    value={vendor.id}
                    className="min-h-11 md:min-h-0"
                    onSelect={() => {
                      onChange(vendor.id)
                      setOpen(false)
                    }}
                  >
                    <Check className={value === vendor.id ? 'mr-2 h-4 w-4 opacity-100' : 'mr-2 h-4 w-4 opacity-0'} />
                    {vendor.name}
                  </CommandItem>
                ))}
              </CommandGroup>
              {mayCreate ? (
                <CommandGroup>
                  <CommandItem
                    value="__new-vendor__"
                    className="min-h-11 md:min-h-0"
                    onSelect={() => {
                      setOpen(false)
                      setDialogOpen(true)
                    }}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    {t('purchase.newVendor')}
                  </CommandItem>
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {mayCreate ? <VendorDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreate={handleCreate} /> : null}
    </>
  )
}
