import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { PlannerQuickRegister } from '@/components/workshop/planner/PlannerQuickRegister'
import {
  isPlannerSearchEmpty,
  type PlannerSearchResults,
  type PlannerSearchVehicle,
} from '@/features/workshop/planner/planner-search-results'

type PlannerQuickRegisterSlotProps = {
  showResults: boolean
  results: PlannerSearchResults
  selectedVehicle: PlannerSearchVehicle | null
  searchTerm: string
  onSelect: (vehicle: PlannerSearchVehicle) => void
  onSearch: (term: string) => void
}

/** Offers the quick register for 0 search hits, only to members who may register vehicles (AUT-2076). */
export function PlannerQuickRegisterSlot({
  showResults,
  results,
  selectedVehicle,
  searchTerm,
  onSelect,
  onSearch,
}: PlannerQuickRegisterSlotProps) {
  const access = useAccess()
  const visible = can(access, 'workshop.order.register') && showResults && !selectedVehicle && isPlannerSearchEmpty(results)
  if (!visible) return null
  return (
    <PlannerQuickRegister
      key={searchTerm}
      searchTerm={searchTerm}
      onCreated={(vehicle) => {
        onSelect(vehicle)
        onSearch('')
      }}
      onExisting={onSearch}
    />
  )
}
