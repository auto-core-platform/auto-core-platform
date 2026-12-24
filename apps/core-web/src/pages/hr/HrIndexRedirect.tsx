import { Navigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { getHrLandingPath } from '@/lib/hr-tabs'

/** `/hr` opens the same page as the "Personal" menu entry. */
export function HrIndexRedirect() {
  return <Navigate to={getHrLandingPath(useAccess())} replace />
}
