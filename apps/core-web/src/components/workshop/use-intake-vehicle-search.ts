import { useMemo } from 'react'
import { useWorkshopSearch } from '@/api/workshop'
import { buildPlannerSearchResults, isPlannerSearchEmpty } from '@/features/workshop/planner/planner-search-results'

/**
 * The search of "Bestand suchen" (AUT-4824). `noHits` and `failed` are about the typed term only: before it is
 * searched, or when the search fails, nobody may read that the customer or the car does not exist.
 */
export function useIntakeVehicleSearch(search: string, debouncedSearch: string) {
  const { data, isLoading, isError } = useWorkshopSearch(debouncedSearch)
  const results = useMemo(() => buildPlannerSearchResults(data), [data])
  const settled = search === debouncedSearch
  const answered = settled && debouncedSearch.length >= 2 && !isLoading && !!data
  return {
    customers: data?.data?.customers ?? [],
    vehicleSearch: {
      results,
      isLoading,
      settled,
      noHits: answered && isPlannerSearchEmpty(results),
      failed: settled && isError && !data,
    },
  }
}

export type IntakeVehicleSearch = ReturnType<typeof useIntakeVehicleSearch>['vehicleSearch']
