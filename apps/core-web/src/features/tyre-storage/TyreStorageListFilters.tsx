import { useId, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import type { StorageLocation } from '@/api/locations'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import { openTyreLabelFromText } from '@/features/tyre-qr/tyre-label-scan-store'
import { useTyreQrScanEnabled } from '@/features/tyre-qr/use-tyre-qr-scan-enabled'
import { TYRE_STORAGE_FEE_OPEN, TYRE_STORAGE_FILTER_ALL, type TyreStorageListViewMode } from './tyre-storage-list-constants'
import {
  countActiveTyreStorageFilters,
  filtersLockedForDueView,
  formatStorageLocationOption,
} from './tyre-storage-list-model'

export type TyreStorageListFiltersProps = {
  viewMode: TyreStorageListViewMode
  search: string
  onSearchChange: (value: string) => void
  season: string
  onSeasonChange: (value: string) => void
  status: string
  onStatusChange: (value: string) => void
  locationId: string
  onLocationIdChange: (value: string) => void
  customerFilter: Customer | null
  onCustomerFilterChange: (customer: Customer | null) => void
  dueFrom: string
  onDueFromChange: (value: string) => void
  dueTo: string
  onDueToChange: (value: string) => void
  fee: string
  onFeeChange: (value: string) => void
  condition: string
  onConditionChange: (value: string) => void
  storageLocations: StorageLocation[]
}

function MobileFilterToggleButton({
  activeCount,
  label,
  panelId,
}: {
  activeCount: number
  label: string
  panelId: string
}) {
  return (
    <CollapsibleTrigger asChild>
      <Button type="button" variant="outline" data-testid="tyre-filters-toggle" aria-controls={panelId} className="min-h-11 shrink-0 gap-2 xl:hidden">
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        <span>{label}</span>
        {activeCount > 0 ? (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
            {activeCount}
          </span>
        ) : null}
      </Button>
    </CollapsibleTrigger>
  )
}

function filterPanelClass(open: boolean): string {
  return open ? 'col-span-2 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:contents' : 'hidden xl:contents'
}

function customerLockClassFor(locked: boolean): string {
  return locked ? 'pointer-events-none opacity-50' : ''
}

function FeeFilterField({ fee, onFeeChange, disabled }: { fee: string; onFeeChange: (value: string) => void; disabled: boolean }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="col-span-2 space-y-1 sm:col-span-1">
      <Label>{t('tyreStorage.list.filters.fee')}</Label>
      <Select value={fee} onValueChange={onFeeChange} disabled={disabled}>
        <SelectTrigger className="min-h-11 w-full xl:w-44" data-testid="tyre-fee-filter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TYRE_STORAGE_FILTER_ALL}>{t('tyreStorage.list.filters.all')}</SelectItem>
          <SelectItem value={TYRE_STORAGE_FEE_OPEN}>{t('tyreStorage.list.filters.feeOpen')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

function ConditionFilterField({ condition, onConditionChange, disabled }: { condition: string; onConditionChange: (value: string) => void; disabled: boolean }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="col-span-2 space-y-1 sm:col-span-1">
      <Label>{t('tyreStorage.list.filters.condition')}</Label>
      <Select value={condition} onValueChange={onConditionChange} disabled={disabled}>
        <SelectTrigger className="min-h-11 w-full xl:w-48" data-testid="tyre-condition-filter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TYRE_STORAGE_FILTER_ALL}>{t('tyreStorage.list.filters.all')}</SelectItem>
          <SelectItem value="LOW_TREAD">{t('tyreStorage.list.filters.lowTread')}</SelectItem>
          <SelectItem value="TOO_OLD">{t('tyreStorage.list.filters.tooOld')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

function CollapsibleFilterFields({
  panelId,
  filtersOpen,
  filtersLocked,
  season,
  onSeasonChange,
  status,
  onStatusChange,
  locationId,
  onLocationIdChange,
  customerFilter,
  onCustomerFilterChange,
  dueFrom,
  onDueFromChange,
  dueTo,
  onDueToChange,
  storageLocations,
  children,
}: Omit<TyreStorageListFiltersProps, 'viewMode' | 'search' | 'onSearchChange' | 'fee' | 'onFeeChange' | 'condition' | 'onConditionChange'> & {
  panelId: string
  filtersOpen: boolean
  filtersLocked: boolean
  children?: React.ReactNode
}) {
  const { t } = useTranslation('inventory')
  const containerClass = filterPanelClass(filtersOpen)
  const customerLockClass = customerLockClassFor(filtersLocked)

  return (
    <div id={panelId} className={containerClass}>
      <div className={`col-span-2 min-w-0 space-y-1 xl:col-span-1 xl:min-w-[16rem] ${customerLockClass}`}>
        <Label id="tyre-filter-customer-label">{t('tyreStorage.list.filters.customer')}</Label>
        <CustomerSearch value={customerFilter} onChange={onCustomerFilterChange} labelledBy="tyre-filter-customer-label" />
      </div>
      <div className="space-y-1">
        <Label>{t('tyreStorage.list.filters.season')}</Label>
        <Select value={season} onValueChange={onSeasonChange} disabled={filtersLocked}>
          <SelectTrigger className="min-h-11 w-full xl:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TYRE_STORAGE_FILTER_ALL}>{t('tyreStorage.list.filters.all')}</SelectItem>
            <SelectItem value="WINTER">{t('tyreStorage.list.filters.winter')}</SelectItem>
            <SelectItem value="SUMMER">{t('tyreStorage.list.filters.summer')}</SelectItem>
            <SelectItem value="ALL_SEASON">{t('tyreStorage.list.filters.allSeason')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{t('tyreStorage.list.filters.status')}</Label>
        <Select value={status} onValueChange={onStatusChange} disabled={filtersLocked}>
          <SelectTrigger className="min-h-11 w-full xl:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TYRE_STORAGE_FILTER_ALL}>{t('tyreStorage.list.filters.all')}</SelectItem>
            <SelectItem value="NEW">{t('tyreStorage.list.filters.new')}</SelectItem>
            <SelectItem value="IN_STORAGE">{t('tyreStorage.list.filters.inStorage')}</SelectItem>
            <SelectItem value="ON_VEHICLE">{t('tyreStorage.list.filters.onVehicle')}</SelectItem>
            <SelectItem value="DISPOSED">{t('tyreStorage.list.filters.disposed')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="col-span-2 space-y-1 sm:col-span-1">
        <Label>{t('tyreStorage.list.filters.location')}</Label>
        <Select value={locationId} onValueChange={onLocationIdChange} disabled={filtersLocked}>
          <SelectTrigger className="min-h-11 w-full xl:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TYRE_STORAGE_FILTER_ALL}>{t('tyreStorage.list.filters.all')}</SelectItem>
            {storageLocations.map((loc) => (
              <SelectItem key={loc.id} value={loc.id}>
                {formatStorageLocationOption(loc)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="col-span-2 grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2" role="group" aria-label={t('tyreStorage.list.filters.dueRange')} data-testid="tyre-due-range">
        <div className="min-w-0 space-y-1 xl:min-w-[10.5rem]">
          <Label>{t('tyreStorage.list.filters.dueFrom')}</Label>
          <DateField
            aria-label={t('tyreStorage.list.filters.dueFrom')}
            className="min-h-11"
            value={dueFrom}
            onChange={onDueFromChange}
            disabled={filtersLocked}
          />
        </div>
        <div className="min-w-0 space-y-1 xl:min-w-[10.5rem]">
          <Label>{t('tyreStorage.list.filters.dueTo')}</Label>
          <DateField
            aria-label={t('tyreStorage.list.filters.dueTo')}
            className="min-h-11"
            value={dueTo}
            onChange={onDueToChange}
            disabled={filtersLocked}
          />
        </div>
      </div>
      {children}
    </div>
  )
}

export function TyreStorageListFilters(props: TyreStorageListFiltersProps) {
  const { t } = useTranslation('inventory')
  const scanEnabled = useTyreQrScanEnabled()
  const [filtersOpen, setFiltersOpen] = useState(false)
  // Radix only mounts closed content when it is hidden for good, so the panel id is wired by hand.
  const panelId = useId()
  const filtersLocked = filtersLockedForDueView(props.viewMode)
  const activeFilterCount = countActiveTyreStorageFilters({
    customerId: props.customerFilter?.id,
    season: props.season,
    status: props.status,
    locationId: props.locationId,
    dueFrom: props.dueFrom,
    dueTo: props.dueTo,
    fee: props.fee,
    condition: props.condition,
  })

  return (
    <Collapsible
      open={filtersOpen}
      onOpenChange={setFiltersOpen}
      className="grid grid-cols-2 gap-3 xl:flex xl:flex-row xl:flex-wrap xl:items-end"
    >
      <div className="col-span-2 flex items-end gap-2 xl:col-span-1">
        <div className="min-w-0 flex-1 space-y-1 xl:flex-none">
          <Label>{t('tyreStorage.list.filters.plateVin')}</Label>
          <Input data-list-filter
            className="max-w-md min-h-11 text-base"
            placeholder={t('tyreStorage.list.filters.searchPlateVin')}
            value={props.search}
            onChange={(event) => props.onSearchChange(event.target.value)}
            onPaste={(event) => {
              if (openTyreLabelFromText(event.clipboardData.getData('text'), scanEnabled)) {
                event.preventDefault()
                props.onSearchChange('')
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && openTyreLabelFromText(props.search, scanEnabled)) props.onSearchChange('')
            }}
            disabled={filtersLocked}
          />
        </div>
        <MobileFilterToggleButton activeCount={activeFilterCount} label={t('tyreStorage.list.filters.toggle')} panelId={panelId} />
      </div>
      <CollapsibleFilterFields
        panelId={panelId}
        filtersOpen={filtersOpen}
        filtersLocked={filtersLocked}
        season={props.season}
        onSeasonChange={props.onSeasonChange}
        status={props.status}
        onStatusChange={props.onStatusChange}
        locationId={props.locationId}
        onLocationIdChange={props.onLocationIdChange}
        customerFilter={props.customerFilter}
        onCustomerFilterChange={props.onCustomerFilterChange}
        dueFrom={props.dueFrom}
        onDueFromChange={props.onDueFromChange}
        dueTo={props.dueTo}
        onDueToChange={props.onDueToChange}
        storageLocations={props.storageLocations}
      >
        <ConditionFilterField condition={props.condition} onConditionChange={props.onConditionChange} disabled={filtersLocked} />
        <FeeFilterField fee={props.fee} onFeeChange={props.onFeeChange} disabled={filtersLocked} />
      </CollapsibleFilterFields>
    </Collapsible>
  )
}
