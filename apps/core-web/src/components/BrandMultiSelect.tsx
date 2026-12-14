import * as React from "react"
import { Check, ChevronsUpDown, X, Loader2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Badge } from "@/components/ui/badge"
import { useBrands } from "@/api/brands"
import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { ensureNamespaceLoaded, i18n } from "@/lib/i18n"

/** True once the lazy `settings` bundle is in the store, so copy never renders as a raw key. */
function useSettingsNamespaceReady(): boolean {
  const [ready, setReady] = React.useState(() => i18n.hasResourceBundle(i18n.language, 'settings'))
  React.useEffect(() => {
    let active = true
    void ensureNamespaceLoaded('settings').then(() => {
      if (active) setReady(true)
    })
    return () => {
      active = false
    }
  }, [])
  return ready
}

/** Brands for the picker; without brand.read (e.g. ACCOUNTING, AUT-2138) nothing is requested and the picker is read-only. */
function useBrandPickerSource(vehicleMakesOnly: boolean) {
  const canReadBrands = can(useAccess(), 'brand.read')
  const { data: brands, isLoading: brandsLoading } = useBrands(
    vehicleMakesOnly ? { isVehicleMake: true } : undefined,
    { enabled: canReadBrands },
  )
  return { brands, brandsLoading, readOnly: !canReadBrands }
}

interface BrandMultiSelectProps {
  value: number[]
  onChange: (brandIds: number[]) => void
  isUpdating?: boolean
  ariaLabel?: string
  vehicleMakesOnly?: boolean
  disabled?: boolean
}

export function BrandMultiSelect({ 
  value, 
  onChange, 
  isUpdating,
  ariaLabel,
  vehicleMakesOnly = false,
  disabled = false,
}: BrandMultiSelectProps) {
  const { t } = useTranslation('settings')
  const namespaceReady = useSettingsNamespaceReady()
  const [open, setOpen] = React.useState(false)
  const { brands, brandsLoading, readOnly } = useBrandPickerSource(vehicleMakesOnly)
  const isLoading = brandsLoading || !namespaceReady

  const selectedBrands = React.useMemo(() => 
    brands?.filter(b => value.includes(b.id)) || [],
    [brands, value]
  )

  const handleRemove = (e: React.MouseEvent, brandId: number) => {
    e.stopPropagation()
    onChange(value.filter(id => id !== brandId))
  }

  const toggleBrand = (brandId: number) => {
    if (value.includes(brandId)) {
      onChange(value.filter(id => id !== brandId))
    } else {
      onChange([...value, brandId])
    }
  }

  const isDisabled = disabled || isUpdating || readOnly

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isDisabled) return
    
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      setOpen(true)
    } else if (e.key === "Escape") {
      setOpen(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <div
            role="combobox"
            aria-expanded={open}
            aria-controls="brand-options"
            aria-label={ariaLabel ?? t('brands.multiSelect.defaultAria')}
            tabIndex={0}
            className={cn(
              "flex min-h-10 w-full flex-wrap items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
              isDisabled && "opacity-70 pointer-events-none"
            )}
            onClick={() => !isDisabled && setOpen(true)}
            onKeyDown={handleKeyDown}
          >
            <div className="flex flex-wrap gap-1.5 flex-1">
              {isLoading ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {namespaceReady && <span>{t('brands.multiSelect.loading')}</span>}
                </div>
              ) : selectedBrands.length > 0 ? (
                selectedBrands.map(brand => (
                  <Badge 
                    key={brand.id} 
                    variant="secondary" 
                    className="bg-muted text-foreground hover:bg-muted-foreground/20 border-none px-2 py-0.5 flex items-center gap-1 font-medium transition-colors"
                  >
                    {brand.name}
                    <button
                      type="button"
                      disabled={isDisabled}
                      className="ml-1 rounded-full outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 hover:bg-muted-foreground/30 p-0.5 max-sm:min-h-11 max-sm:min-w-11 disabled:cursor-not-allowed"
                      onClick={(e) => handleRemove(e, brand.id)}
                    >
                      <X className="h-3 w-3" />
                      <span className="sr-only">{t('brands.multiSelect.removeAria', { name: brand.name })}</span>
                    </button>
                  </Badge>
                ))
              ) : (
                <span className="text-muted-foreground">{t('brands.multiSelect.placeholder')}</span>
              )}
            </div>
            <div className="flex items-center shrink-0 gap-2 ml-2">
              {isUpdating && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              <ChevronsUpDown className="h-4 w-4 opacity-50 text-muted-foreground" />
            </div>
          </div>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-0" align="start">
          <Command>
            <CommandInput placeholder={t('brands.multiSelect.search')} className="h-9" />
            <CommandList id="brand-options">
              <CommandEmpty>{t('brands.multiSelect.empty')}</CommandEmpty>
              <CommandGroup>
                {brands
                  ?.filter((brand) => !value.includes(brand.id))
                  .map((brand) => (
                    <CommandItem
                      key={brand.id}
                      value={brand.name}
                      onSelect={() => !isDisabled && toggleBrand(brand.id)}
                      className={cn(
                        "cursor-pointer",
                        isDisabled && "opacity-50 pointer-events-none"
                      )}
                    >
                      <div className="mr-2 flex h-4 w-4 items-center justify-center rounded-sm border border-primary opacity-50 [&_svg]:invisible">
                        <Check className={cn("h-4 w-4")} />
                      </div>
                      {brand.name}
                    </CommandItem>
                  ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}
