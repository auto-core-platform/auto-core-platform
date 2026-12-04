import type { ReactNode } from 'react'

import type { TyreSet } from '@/api/tyre-storage'

import { TyreDueGroups } from './TyreDueGroups'
import type { TyreStorageListViewMode } from './tyre-storage-list-constants'

type Props = {
  viewMode: TyreStorageListViewMode
  rows: TyreSet[]
  isLoading: boolean
  /** The paged table shown outside the due view. */
  children: ReactNode
}

/** Due view shows day groups; the full list stays a paged table. */
export function TyreStorageListResults({ viewMode, rows, isLoading, children }: Props) {
  if (viewMode === 'due') {
    return <TyreDueGroups rows={rows} now={new Date()} isLoading={isLoading} />
  }
  return <>{children}</>
}
