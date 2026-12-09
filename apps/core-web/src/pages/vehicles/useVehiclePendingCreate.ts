import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useCreateVehicle } from '@/api/vehicles'
import type { useVehicleListState } from '@/api/vehicle-list'
import type { components } from '@/api/generated/openapi'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'
import { useAccess } from '@/access/use-access'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { toastSuccessWithOpen, toastSuccessWithOpenAnd } from '@/lib/toast-actions'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'

type CreateVehicleDto = components['schemas']['CreateVehicleDto']
type PendingVehicleRow = { id: string; vehicle: string; year: number; vin: string; plate: string; customer: string }

/** The vehicle list's create: a pending row until the server answers (ADR-0036 R1), then a reload of the list. */
export function useVehiclePendingCreate<TRow extends PendingVehicleRow>(
  list: Pick<ReturnType<typeof useVehicleListState>, 'dataUpdatedAt' | 'tableProps'>,
  serverRows: TRow[],
) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const access = useAccess()
  const createVehicle = useCreateVehicle()
  // The cursor list never refetches after the create on its own (`staleTime: 'static'`, ADR-0035): reload it so the placeholder turns into the server row.
  const infiniteKey = 'infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined
  const { refresh: refreshList } = useInfiniteListRefresh(infiniteKey)
  const buildRow = useCallback(
    (localId: string, payload: CreateVehicleDto) =>
      ({
        id: localId,
        vehicle: `${payload.make} ${payload.model}`,
        year: payload.year,
        vin: payload.vin || t('shared.notAvailable'),
        plate: payload.plate || t('shared.notAvailable'),
        customer: '',
      }) as TRow,
    [t],
  )
  return useListPendingCreate<CreateVehicleDto, TRow>({
    create: createVehicle.mutateAsync,
    buildRow,
    serverRows,
    dataUpdatedAt: list.dataUpdatedAt,
    describeError: (error) =>
      describePendingCreateError(error, { unconfirmed: t('dialog.createUnconfirmed'), failed: t('dialog.saveFailed') }),
    onCreated: (created, payload) => {
      const detailPath = `/vehicles/${created.id}`
      const open = () => navigate(detailPath)
      // Werkstattauftrag only with an owner (the order needs one) and for roles that may start it.
      if (payload.customer_id && createVehiclePageActions(t).startService.isAllowed(access)) {
        toastSuccessWithOpenAnd(t('dialog.created'), open, {
          label: t('detail.serviceOrder'),
          onClick: () => navigate(buildActionDialogHref(detailPath, ENTITY_ACTION_IDS.vehicleStartService)),
        })
      } else {
        toastSuccessWithOpen(t('dialog.created'), open)
      }
      void refreshList().catch(() => undefined)
    },
  })
}
