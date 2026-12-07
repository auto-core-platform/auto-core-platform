import { useEffect, useMemo } from 'react'
import { useWorkshopSearch } from '@/api/workshop'
import {
  buildPlannerSearchResults,
  pickAutoSelectVehicle,
  type PlannerSearchVehicle,
} from './planner-search-results'

/** Debounced planner search: grouped results plus auto-selection of a lone customer vehicle. */
export function usePlannerSearch(
  query: string,
  onAutoSelect: (vehicle: PlannerSearchVehicle) => void,
) {
  const { data, isLoading } = useWorkshopSearch(query)
  const searchResults = useMemo(() => buildPlannerSearchResults(data), [data])
  const showResults = query.length >= 2 && !isLoading && !!data
  const autoVehicle = showResults ? pickAutoSelectVehicle(searchResults) : null

  useEffect(() => {
    if (autoVehicle) onAutoSelect(autoVehicle)
  }, [autoVehicle, onAutoSelect])

  return { searchResults, showResults, searchLoading: isLoading }
}
