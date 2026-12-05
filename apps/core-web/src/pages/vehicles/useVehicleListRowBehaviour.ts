import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'

import { vehicleDetailQueryOptions } from '@/api/vehicles'
import { canOpenVehicle } from '@/features/actions/action-role-predicates'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createVehicleRowActions,
  type VehicleListRow,
} from '@/features/actions/vehicle-row-actions'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'

export function useVehicleListRowBehaviour(
  t: TFunction<'vehicles'>,
  navigate: NavigateFunction,
  openPeek: (id: string) => void,
  records: VehicleListRow[],
) {
  const access = useActionAccess()
  const queryClient = useQueryClient()
  const vehicleActionDefinitions = useMemo(() => {
    const { edit, startService, changeCustomer, addParty } = createVehiclePageActions(t)
    return [...createVehicleRowActions(t), edit, startService, changeCustomer, addParty]
  }, [t])

  const prefetchVehicleDetail = useCallback(
    (row: VehicleListRow) => {
      if (!canOpenVehicle(access)) return
      scheduleDetailPrefetch(queryClient, vehicleDetailQueryOptions(row.id))
    },
    [queryClient, access],
  )

  const tableRowBehaviour = useMemo(
    () => ({
      getRowHref: (row: VehicleListRow) =>
        canOpenVehicle(access) ? `/vehicles/${row.id}` : undefined,
      getRowAccessibleName: (row: VehicleListRow) => t('list.rowAria', { vehicle: row.vehicle }),
      onRowClick: (row: VehicleListRow) => {
        if (canOpenVehicle(access)) openPeek(row.id)
      },
      onRowPrefetch: prefetchVehicleDetail,
    }),
    [openPeek, prefetchVehicleDetail, access, t],
  )

  const runContext = useMemo(() => ({ navigate, t }), [navigate, t])

  useRegistryRowShortcuts({
    access,
    definitions: vehicleActionDefinitions,
    runContext,
    records,
  })

  return useRegistryRowBehaviour({
    access,
    definitions: vehicleActionDefinitions,
    runContext,
    tableBehaviour: tableRowBehaviour,
  })
}
