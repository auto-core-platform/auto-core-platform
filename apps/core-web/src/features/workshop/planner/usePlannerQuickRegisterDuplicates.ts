import { useEffect, useState } from 'react'
import { formatCustomerName } from '@/lib/format-customer-name'
import { useWorkshopSearch } from '@/api/workshop'
import { buildPlannerSearchResults } from './planner-search-results'

function useDebounced(value: string): string {
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), 300)
    return () => clearTimeout(timer)
  }, [value])
  return debounced
}

/** Labels of existing customers and vehicles that match the typed phone/plate (tenant-scoped search). */
export function usePlannerQuickRegisterDuplicates(queries: string[]): string[] {
  const first = useDebounced(queries[0] ?? '')
  const second = useDebounced(queries[1] ?? '')
  const live = (query: string) => (query && queries.includes(query) ? query : '')
  const hits = [
    buildPlannerSearchResults(useWorkshopSearch(live(first)).data),
    buildPlannerSearchResults(useWorkshopSearch(live(second)).data),
  ]
  const labels = hits.flatMap(({ customers, vehicles }) => [
    ...customers.map(({ customer }) => formatCustomerName(customer)),
    ...vehicles.map((v) => [v.plate, `${v.make} ${v.model}`.trim()].filter(Boolean).join(' · ')),
  ])
  return [...new Set(labels)]
}
