import { useCallback } from 'react'
import { useDataTableUrl } from '@/hooks/use-data-table-url'

const PARAM = 'includeInactive'

/** "Inaktive anzeigen" lives in the address, so Back from a supplier restores it (AUT-3716). */
export function useShowInactive() {
  const { searchParams, updateSearch } = useDataTableUrl()
  const setShowInactive = useCallback(
    (next: boolean) =>
      updateSearch((current) => {
        const params = new URLSearchParams(current)
        if (next) params.set(PARAM, 'true')
        else params.delete(PARAM)
        return { next: params, replace: true }
      }),
    [updateSearch],
  )
  return [searchParams.get(PARAM) === 'true', setShowInactive] as const
}
