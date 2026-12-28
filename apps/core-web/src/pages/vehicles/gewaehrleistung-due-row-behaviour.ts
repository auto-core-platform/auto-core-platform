import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDueRowActions } from './due-row-actions'
import type { DueRow } from './gewaehrleistung-due-rows'

/** Row link, accessible name, click and context menu of the warranty due list. */
export function useDueRowBehaviour() {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const getReason = useCallback((row: DueRow) => t('gewaehrleistungDue.rowReason', { date: row.warrantyEndsLabel }), [t])
  const getRowContextActions = useDueRowActions(getReason)
  return {
    getRowHref: (row: DueRow) => `/vehicles/${row.vehicleId}`,
    getRowAccessibleName: (row: DueRow) => t('list.rowAria', { vehicle: `${row.vehicle} ${row.vehicleDetail}` }),
    onRowClick: (row: DueRow) => navigate(`/vehicles/${row.vehicleId}`),
    getRowContextActions,
  }
}
