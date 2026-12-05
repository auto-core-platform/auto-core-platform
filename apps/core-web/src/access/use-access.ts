import * as React from 'react'
import { useMePermissionsQuery } from '@/api/me-permissions'
import { NO_ACCESS, toAccess, type Access } from './access'

/** The member's effective access. `ready` is false until the API answered; nothing is allowed before then. */
export function useAccess(): Access {
  const { data } = useMePermissionsQuery()
  return React.useMemo(() => (data ? toAccess(data) : NO_ACCESS), [data])
}
