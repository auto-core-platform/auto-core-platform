import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/data-table/DataTable'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useGewaehrleistungDueListState } from '@/api/gewaehrleistung-due-list'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { useAccess } from '@/access/use-access'
import { canAll } from '@/access/access'
import type { GewaehrleistungFollowUpStand } from '@/api/vehicle-stock'
import { FollowUpStandFilter } from './gewaehrleistung-follow-up'
import { useDueColumns } from './gewaehrleistung-due-columns'
import { dueEmptyKey, FollowUpRowDialog, parseDaysParam, WindowSelect, type DueWindow } from './gewaehrleistung-due-controls'
import { dueTableProps, useDueTableRows, useResetPageOnChange, type DueRow } from './gewaehrleistung-due-rows'

// The API serves the end day ascending; showing it as the active sort puts the arrow in the column header.
const DEFAULT_SORTING = [{ id: 'warrantyEnds', desc: false }]

export default function GewaehrleistungDueList() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [windowDays, setWindowDays] = useState<DueWindow>(() => parseDaysParam(searchParams.get('days')))
  const [stand, setStand] = useState<GewaehrleistungFollowUpStand>('ACTIVE')
  const [followUpRow, setFollowUpRow] = useState<DueRow | null>(null)
  const canFollowUp = canAll(useAccess(), ['vehicle.update'])
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25, initialSorting: DEFAULT_SORTING })
  const { setPagination } = tableState
  const { search } = queryParams
  const listState = useGewaehrleistungDueListState(windowDays, stand, queryParams)
  useResetPageOnChange([windowDays, stand, search], setPagination)

  const { filteredRows, pageRows } = useDueTableRows(listState, queryParams, tableState.pagination)

  const columns = useDueColumns(canFollowUp, setFollowUpRow)

  return (
    <div className="space-y-6">
      <PageHeader className="mb-0" title={t('gewaehrleistungDue.title')} description={t('gewaehrleistungDue.description')} />
      <WindowSelect value={windowDays} onChange={setWindowDays} />
      <FollowUpStandFilter value={stand} onChange={setStand} />
      <DataTable
        columns={columns}
        data={pageRows}
        pageCount={Math.max(1, Math.ceil(filteredRows.length / tableState.pagination.pageSize))}
        emptyStateMessage={t(dueEmptyKey(windowDays))}
        searchPlaceholder={t('gewaehrleistungDue.searchPlaceholder')}
        rowBehaviour={{
          getRowHref: (row) => `/vehicles/${row.vehicleId}`,
          getRowAccessibleName: (row) => t('list.rowAria', { vehicle: `${row.vehicle} ${row.vehicleDetail}` }),
          onRowClick: (row) => navigate(`/vehicles/${row.vehicleId}`),
        }}
        {...tableState}
        {...dueTableProps(listState)}
      />
      <FollowUpRowDialog row={followUpRow} onClose={() => setFollowUpRow(null)} />
    </div>
  )
}
