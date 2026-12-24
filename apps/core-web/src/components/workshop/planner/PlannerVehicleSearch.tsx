import { useState } from 'react'
import { IntakePaymentHint } from '@/components/customers/OverdueInvoicesHint'
import { useTranslation } from 'react-i18next'
import { useSearchHitKeys } from '@/components/ui/use-search-hits'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PlannerOpenOrders } from '@/components/workshop/planner/PlannerOpenOrders'
import { PlannerQuickRegisterSlot } from '@/components/workshop/planner/PlannerQuickRegisterSlot'
import { PlannerSearchResultList } from '@/components/workshop/planner/PlannerSearchResultList'
import { PlannerSelectedVehicle } from '@/components/workshop/planner/PlannerSelectedVehicle'
import { plannerListedResults, type PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { usePlannerSearch } from '@/features/workshop/planner/usePlannerSearch'

type Props = {
  search: string
  debouncedSearch: string
  onSearch: (value: string) => void
  selectedVehicle: PlannerSearchVehicle | null
  onSelectVehicle: (vehicle: PlannerSearchVehicle) => void
}

/** Vehicle/customer search of the create sheet. The hit list closes after a pick and reopens when the text changes. */
export function PlannerVehicleSearch({ search, debouncedSearch, onSearch, selectedVehicle, onSelectVehicle }: Props) {
  const { t } = useTranslation('workshop')
  const [picked, setPicked] = useState(false)
  const { searchResults, showResults, searchLoading } = usePlannerSearch(debouncedSearch, onSelectVehicle)
  const shown = showResults && !picked ? plannerListedResults(searchResults, selectedVehicle) : null
  const listed = shown ? shown.customers.flatMap((c) => c.vehicles).concat(shown.vehicles) : []
  const keys = useSearchHitKeys<PlannerSearchVehicle, HTMLUListElement>(listed, (vehicle) => {
    onSelectVehicle(vehicle)
    setPicked(true)
  }, search === debouncedSearch && !searchLoading)
  return (
    <div className="space-y-2">
      <Label htmlFor="planner-search" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.searchLabel')}</Label>
      <Input data-list-filter
        id="planner-search"
        aria-required
        value={search}
        onChange={(event) => {
          setPicked(false)
          onSearch(event.target.value)
        }}
        onKeyDown={keys.onInputKeyDown}
        placeholder={t('planner.createSheet.searchPlaceholder')}
      />
      {selectedVehicle && <PlannerSelectedVehicle vehicle={selectedVehicle} />}
      <IntakePaymentHint customer={selectedVehicle?.customer} />
      {selectedVehicle && <PlannerOpenOrders vehicleId={selectedVehicle.id} />}
      {searchLoading && <p className="text-xs text-muted-foreground">{t('planner.createSheet.searching')}</p>}
      {showResults && !picked && (
        <PlannerSearchResultList
          listRef={keys.listRef}
          results={shown}
          selectedId={selectedVehicle?.id}
          onSelect={(vehicle) => {
            onSelectVehicle(vehicle)
            setPicked(true)
          }}
        />
      )}
      <PlannerQuickRegisterSlot
        showResults={showResults}
        results={searchResults}
        selectedVehicle={selectedVehicle}
        searchTerm={debouncedSearch}
        onSelect={onSelectVehicle}
        onSearch={onSearch}
      />
    </div>
  )
}
