import * as React from 'react'
import { useMePermissionsQuery } from '@/api/me-permissions'
import { NO_ACCESS, toAccess, type Access } from './access'

const LOAD_FAILED: Access = { ...NO_ACCESS, failed: true }

/** The member's effective access. `ready` is false until the API answered; nothing is allowed before then. */
export function useAccess(): Access {
  const { data, isError } = useMePermissionsQuery()
  return React.useMemo(() => (data ? toAccess(data) : isError ? LOAD_FAILED : NO_ACCESS), [data, isError])
}

/** Asks the permission endpoint again after a failed load. */
export function useRetryAccess(): () => void {
  const { refetch } = useMePermissionsQuery()
  return React.useCallback(() => {
    void refetch()
  }, [refetch])
}
