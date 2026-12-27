import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { Brand, Vendor } from '@/api/types'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { readRecentVendorIds } from './recent-vendors'
import { useVendorHighlight } from './useVendorHighlight'
import { createVendorSearchFilter } from './vendor-search-match'

const ALL_BRANDS = 'all'
const RECENT_PREFIX = 'recent-'

function vendorBrands(vendor: Vendor): Brand[] {
  return vendor.supportedBrands ?? []
}

/** What the search looks at: name, account number, our customer number there and brands. */
function vendorKeywords(vendor: Vendor): string[] {
  return [vendor.name, vendor.account_number, vendor.own_customer_number, ...vendorBrands(vendor).map((brand) => brand.name)].filter(
    (value): value is string => Boolean(value),
  )
}

/** Only brands that have at least one vendor, so the filter never leads to an empty list. */
function brandsWithVendors(vendors: Vendor[]): Brand[] {
  const byId = new Map<number, Brand>()
  for (const vendor of vendors) for (const brand of vendorBrands(vendor)) byId.set(brand.id, brand)
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function VendorRow({
  vendor,
  prefix,
  selected,
  onPick,
}: {
  vendor: Vendor
  prefix: string
  selected: boolean
  onPick: (vendor: Vendor) => void
}) {
  const brandNames = vendorBrands(vendor).map((brand) => brand.name)
  return (
    <CommandItem
      value={`${prefix}${vendor.id}`}
      keywords={vendorKeywords(vendor)}
      onSelect={() => onPick(vendor)}
      className="min-h-11 flex-col items-start gap-0.5"
    >
      <span className="flex items-center gap-2 font-medium">
        {vendor.name}
        {selected && <Check aria-hidden="true" className="h-4 w-4" />}
      </span>
      <span className="text-xs text-muted-foreground">
        {[vendor.account_number, ...brandNames].filter(Boolean).join(' · ')}
      </span>
    </CommandItem>
  )
}

function BrandFilter({ brands, value, onChange }: { brands: Brand[]; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('finance')
  if (brands.length === 0) return null
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-64 max-sm:min-h-11" aria-label={t('purchaseOrders.create.brandFilter')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_BRANDS}>{t('purchaseOrders.create.brandAll')}</SelectItem>
        {brands.map((brand) => (
          <SelectItem key={brand.id} value={String(brand.id)}>
            {brand.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function PurchaseOrderVendorPicker({
  vendors,
  selectedVendorId,
  onPick,
  disabled,
}: {
  vendors: Vendor[]
  selectedVendorId: string
  onPick: (vendor: Vendor) => void
  disabled: boolean
}) {
  const { t } = useTranslation('finance')
  const [brandFilter, setBrandFilter] = useState(ALL_BRANDS)
  const [recentIds] = useState(readRecentVendorIds)
  const searchRef = useRef<HTMLInputElement>(null)
  const hasVendors = vendors.length > 0
  useEffect(() => {
    searchRef.current?.focus()
  }, [hasVendors])

  const brands = useMemo(() => brandsWithVendors(vendors), [vendors])
  const visible = useMemo(
    () =>
      brandFilter === ALL_BRANDS
        ? vendors
        : // A vendor without brands may supply every brand (AUT-4351).
          vendors.filter((vendor) => vendorBrands(vendor).length === 0 || vendorBrands(vendor).some((brand) => String(brand.id) === brandFilter)),
    [vendors, brandFilter],
  )
  const recent = useMemo(
    () =>
      recentIds
        .map((id) => visible.find((vendor) => vendor.id === id))
        .filter((vendor): vendor is Vendor => Boolean(vendor)),
    [recentIds, visible],
  )

  const searchFilter = useMemo(() => createVendorSearchFilter(visible.map(vendorKeywords)), [visible])

  // One row carries the highlight: the "recently used" one if the vendor is listed twice.
  const selectedRow = recent.some((vendor) => vendor.id === selectedVendorId) ? `${RECENT_PREFIX}${selectedVendorId}` : selectedVendorId
  const { search, setSearch, highlighted, onHighlight, listRef, onKeyDown } = useVendorHighlight(
    selectedRow,
    Boolean(selectedVendorId),
    brandFilter,
  )

  if (vendors.length === 0) {
    return <p className="text-muted-foreground">{t('purchaseOrders.create.noVendors')}</p>
  }

  return (
    <div className="space-y-3">
      <BrandFilter brands={brands} value={brandFilter} onChange={setBrandFilter} />
      <Command className="rounded-md border" label={t('purchaseOrders.create.searchLabel')} filter={searchFilter} value={highlighted} onValueChange={onHighlight} onKeyDown={onKeyDown} aria-disabled={disabled}>
        <CommandInput
          ref={searchRef}
          value={search}
          onValueChange={setSearch}
          aria-label={t('purchaseOrders.create.searchLabel')}
          placeholder={t('purchaseOrders.create.searchPlaceholder')}
        />
        <CommandList ref={listRef} className="max-h-[50vh]" label={t('purchaseOrders.create.listLabel')}>
          <CommandEmpty>{t('purchaseOrders.create.noMatch')}</CommandEmpty>
          {recent.length > 0 && (
            <CommandGroup heading={t('purchaseOrders.create.recent')}>
              {recent.map((vendor) => (
                <VendorRow key={vendor.id} vendor={vendor} prefix={RECENT_PREFIX} selected={vendor.id === selectedVendorId} onPick={onPick} />
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading={t('purchaseOrders.create.allVendors')}>
            {visible.map((vendor) => (
              <VendorRow key={vendor.id} vendor={vendor} prefix="" selected={vendor.id === selectedVendorId} onPick={onPick} />
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  )
}
