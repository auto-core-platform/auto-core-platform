import { useCallback, useState } from 'react'
import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { canCreateVendor } from '@/features/actions/action-role-predicates'
import { useCreateVendor, useVendor, useVendors } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { getErrorMessage } from '@/lib/error-utils'
import { describePendingCreateError, type ReopenedCreate } from '@/features/interaction/use-list-pending-create'
import { VendorDialog } from '@/pages/vendors/VendorDialog'
import type { VendorCreateRequest } from '@/pages/vendors/useVendorPendingCreate'
import { parseAccountNumberTaken } from '@/pages/vendors/vendor-duplicate'

interface PurchaseVendorPickerProps {
  value: string
  onChange: (vendorId: string) => void
  disabled?: boolean
  required?: boolean
}

/** Vendors matching the typed text (server-side), so a vendor beyond the first page is found by typing (AUT-1711). */
function useVendorMatches(search: string, enabled: boolean): { matches: Vendor[]; loaded: boolean } {
  const { data } = useVendors({ page: 1, pageSize: 20, search: search || undefined, filters: [] }, { enabled })
  return { matches: data?.data ?? [], loaded: data !== undefined }
}

/**
 * Creates the vendor, selects it and reports the outcome. A refusal leaves the selection unchanged and hands the
 * entries back as `draft`, so the dialog opens again with them (AUT-3710).
 */
function useCreateVendorAndSelect(onChange: (vendorId: string) => void) {
  const { t: tf } = useTranslation('finance')
  const createVendor = useCreateVendor()
  const [draft, setDraft] = useState<ReopenedCreate<VendorCreateRequest> | null>(null)
  const clearDraft = useCallback(() => setDraft(null), [])
  const create = (input: VendorCreateRequest) => {
    createVendor.mutateAsync(input).then(
      (created) => {
        onChange(created.id)
        toast.success(tf('vendors.dialog.created'))
      },
      (error: unknown) => {
        const fallback = describePendingCreateError(error, {
          unconfirmed: tf('vendors.dialog.createUnconfirmed'),
          failed: tf('vendors.dialog.createFailed'),
        })
        const message = parseAccountNumberTaken(error) ? getErrorMessage(error, tf('vendors.dialog.createFailed')) : fallback
        toast.error(message)
        setDraft({ payload: input, error, message })
      },
    )
  }
  return { create, draft, clearDraft }
}

function VendorOptions({
  matches,
  loaded,
  value,
  onPick,
}: {
  matches: Vendor[]
  loaded: boolean
  value: string
  onPick: (vendorId: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      {loaded && matches.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">{t('purchase.vendorEmpty')}</p>
      ) : null}
      <CommandGroup>
        {matches.map((vendor) => (
          <CommandItem key={vendor.id} value={vendor.id} className="min-h-11 md:min-h-0" onSelect={() => onPick(vendor.id)}>
            <Check className={value === vendor.id ? 'mr-2 h-4 w-4 opacity-100' : 'mr-2 h-4 w-4 opacity-0'} />
            {vendor.name}
          </CommandItem>
        ))}
      </CommandGroup>
    </>
  )
}

function NewVendorOption({ onSelect }: { onSelect: () => void }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <CommandGroup>
      <CommandItem value="__new-vendor__" className="min-h-11 md:min-h-0" onSelect={onSelect}>
        <Plus className="mr-2 h-4 w-4" />
        {t('purchase.newVendor')}
      </CommandItem>
    </CommandGroup>
  )
}

export function PurchaseVendorPicker({ value, onChange, disabled, required }: PurchaseVendorPickerProps) {
  const { t } = useTranslation('vehicleStock')
  const mayCreate = canCreateVendor(useAccess())
  const [open, setOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim(), 250)
  const { matches, loaded } = useVendorMatches(debouncedSearch, open)
  const { data: selected } = useVendor(value)
  const { create, draft, clearDraft } = useCreateVendorAndSelect(onChange)

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setSearch('')
  }

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-label={t('purchase.vendor')}
            aria-expanded={open}
            aria-required={required ? true : undefined}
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
              <VendorOptions
                matches={matches}
                loaded={loaded}
                value={value}
                onPick={(vendorId) => {
                  onChange(vendorId)
                  handleOpenChange(false)
                }}
              />
              {mayCreate ? (
                <NewVendorOption
                  onSelect={() => {
                    handleOpenChange(false)
                    setDialogOpen(true)
                  }}
                />
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {mayCreate ? (
        <VendorDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreate={create} draft={draft} onDraftConsumed={clearDraft} />
      ) : null}
    </>
  )
}
