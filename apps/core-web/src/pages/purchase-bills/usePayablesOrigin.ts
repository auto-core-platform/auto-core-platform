import { useLocation } from 'react-router-dom'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { readListOrigin } from '@/lib/list-origin'

/** Set when the bill was opened from the payables list. */
export function usePayablesOrigin() {
    return readListOrigin(useLocation().state, APP_ROUTE_PATHS.payables)
}
