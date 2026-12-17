import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'

import type { Vehicle } from '@/api/types'
import { vehicleDetailQueryOptions, type VehicleListApiRow } from '@/api/vehicles'
import type { useVehicleListState } from '@/api/vehicle-list'
import { useAccess } from '@/access/use-access'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { toastSuccessWithOpen, toastSuccessWithOpenAnd } from '@/lib/toast-actions'
import { useInfiniteListRefresh } from '@/hooks/useInfiniteListRefresh'

/**
 * The vehicle list after a create the server confirmed (the dialog waits for it, so there is no placeholder row).
 * The saved vehicle is loaded and stays on top until the list holds it, wherever the sort puts it; the list reloads.
 */
export function useVehicleCreated<TRow extends { id: string }>(
  list: Pick<ReturnType<typeof useVehicleListState>, 'tableProps' | 'episodeKey'>,
  serverRows: TRow[],
  /** Maps the loaded vehicle to a list row. */
  toRow: (vehicle: VehicleListApiRow) => TRow,
) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const access = useAccess()
  const queryClient = useQueryClient()
  const [pinned, setPinned] = useState<TRow | null>(null)
  // The cursor list never refetches after the create on its own (`staleTime: 'static'`, ADR-0035): reload it.
  const infiniteKey = 'infinite' in list.tableProps ? list.tableProps.infinite?.queryKey : undefined
  const { refresh: refreshList } = useInfiniteListRefresh(infiniteKey)

  // A pinned row lasts until the next reload: gone once the list holds it, or when the list's query changes.
  const previousEpisode = useRef(list.episodeKey)
  useEffect(() => {
    const queryChanged = previousEpisode.current !== list.episodeKey
    previousEpisode.current = list.episodeKey
    setPinned((current) => (current && (queryChanged || serverRows.some((row) => row.id === current.id)) ? null : current))
  }, [list.episodeKey, serverRows])

  const onSaved = useCallback(
    (vehicle: Vehicle) => {
      const detailPath = `/vehicles/${vehicle.id}`
      const open = () => navigate(detailPath)
      // Werkstattauftrag only with an owner (the order needs one) and for roles that may start it.
      if ((vehicle.customer_id ?? vehicle.customer?.id) && createVehiclePageActions(t).startService.isAllowed(access)) {
        toastSuccessWithOpenAnd(t('dialog.created'), open, {
          label: t('detail.serviceOrder'),
          onClick: () => navigate(buildActionDialogHref(detailPath, ENTITY_ACTION_IDS.vehicleStartService)),
        })
      } else {
        toastSuccessWithOpen(t('dialog.created'), open)
      }
      void refreshList().catch(() => undefined)
      void queryClient
        .fetchQuery(vehicleDetailQueryOptions<VehicleListApiRow>(vehicle.id))
        .then((loaded) => setPinned(toRow(loaded)), () => undefined)
    },
    [access, navigate, queryClient, refreshList, t, toRow],
  )

  const rows = useMemo(
    () => (pinned && !serverRows.some((row) => row.id === pinned.id) ? [pinned, ...serverRows] : serverRows),
    [pinned, serverRows],
  )
  return { rows, onSaved }
}
