import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { TyreSet } from '@/api/tyre-storage'
import { useIsTablet } from '@/components/data-table/use-tablet-column-visibility'

import { createTyreStorageListColumns } from './tyre-storage-list-columns'
import type { TyreStorageListViewMode } from './tyre-storage-list-constants'

/** Columns of the tyre storage list for the shown view and screen width. */
export function useTyreStorageListColumns(
  viewMode: TyreStorageListViewMode,
  feeCell: ((tyreSet: TyreSet) => React.ReactNode) | undefined,
) {
  const { t } = useTranslation('inventory')
  const tablet = useIsTablet()
  return useMemo(
    () => createTyreStorageListColumns({ t, emDash: t('shared.emDash'), viewMode, tablet, feeCell }),
    [t, viewMode, tablet, feeCell],
  )
}
