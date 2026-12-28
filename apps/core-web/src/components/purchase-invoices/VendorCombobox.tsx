import * as React from 'react'
import { useEffect } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useVendor, useVendors } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { selectableVendors } from '@/lib/selectable-vendors'
import { ensureNamespaceLoaded } from '@/lib/i18n'

interface VendorComboboxProps {
    value?: string
    onChange: (vendorId: string) => void
    /** Filter use: adds an entry that resets the vendor, shown with this label. */
    clearLabel?: string
    onClear?: () => void
    /** Extra props for the trigger button (id, aria-invalid, aria-describedby ...). */
    triggerProps?: React.ComponentProps<typeof Button>
}

/** AUT-2585: a selected vendor beyond the first list page is shown by id lookup. */
function useSelectedVendor(value: string | undefined, listed: Vendor[]): Vendor | undefined {
  const inList = listed.find((v) => v.id === value)
  const { data: fetched } = useVendor(inList ? '' : (value ?? ''))
  return inList ?? (fetched?.id === value ? fetched : undefined)
}

export function VendorCombobox({ value, onChange, clearLabel, onClear, triggerProps }: VendorComboboxProps) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const [open, setOpen] = React.useState(false)
  // As a list filter the vendors load once the picker opens or a vendor is applied, not on every list visit.
  // AUT-1835: inactive vendors are not offered for new documents; the one already selected stays visible.
  const { data: responseData } = useVendors(undefined, { enabled: !onClear || open || Boolean(value), includeInactive: true })

  const allVendors = (Array.isArray(responseData) ? responseData : responseData?.data || []) as Vendor[]
  // As a list filter (`onClear`) every vendor stays selectable, so the bills of an inactive vendor can still be found.
  const vendors = onClear ? allVendors : selectableVendors(allVendors, value)

  const selectedVendor = useSelectedVendor(value, allVendors)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          {...triggerProps}
          role="combobox"
          aria-expanded={open}
          aria-label={onClear ? clearLabel : undefined}
          className={cn(onClear ? "h-11 w-full justify-between md:h-8 md:w-56" : "w-full justify-between", triggerProps?.className)}
        >
          <span className="truncate">{selectedVendor ? selectedVendor.name : (onClear ? clearLabel : t('purchaseInvoices.vendorCombobox.placeholder'))}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0">
        <Command>
          <CommandInput className="max-sm:h-11" placeholder={t('purchaseInvoices.vendorCombobox.searchPlaceholder')} />
          <CommandList>
            <CommandEmpty>{t('purchaseInvoices.vendorCombobox.empty')}</CommandEmpty>
            <CommandGroup>
              {onClear && (
                <CommandItem
                  value={clearLabel}
                  onSelect={() => {
                    onClear()
                    setOpen(false)
                  }}
                >
                  {clearLabel}
                </CommandItem>
              )}
              {vendors?.map((vendor) => (
                <CommandItem
                  key={vendor.id}
                  value={vendor.name}
                  className="max-sm:min-h-11"
                  onSelect={() => {
                    onChange(vendor.id)
                    setOpen(false)
                  }}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4",
                      value === vendor.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  {vendor.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
