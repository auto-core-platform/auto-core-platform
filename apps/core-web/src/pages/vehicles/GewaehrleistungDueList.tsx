import { useCallback, useEffect, useMemo, useState } from 'react'
import { DASHBOARD_WIDGET_SOURCE_GEWAEHRLEISTUNG_DUE } from '@/features/dashboard-widgets/sources'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/data-table/DataTable'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useGewaehrleistungDueListState } from '@/api/gewaehrleistung-due-list'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { useAccess } from '@/access/use-access'
import { canAll } from '@/access/access'
import { FollowUpStandFilter } from './gewaehrleistung-follow-up'
import { useDueColumns } from './gewaehrleistung-due-columns'
import { CallReasonDialog, type ReleasedCalls } from './gewaehrleistung-phone'
import {
  dueEmptyKey,
  DueScopeLine,
  useDueSiteScope,
  useDueStandParam,
  FollowUpRowDialog,
  SiteFilter,
  useDueWindowParam,
  WindowSelect,
} from './gewaehrleistung-due-controls'
import { useDueRowActions } from './due-row-actions'
import { dueTableProps, useDueTableRows, useResetPageOnChange, type DueRow } from './gewaehrleistung-due-rows'

// The API serves the end day ascending; showing it as the active sort puts the arrow in the column header.
const DEFAULT_SORTING = [{ id: 'warrantyEnds', desc: false }]

export default function GewaehrleistungDueList() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const navigate = useNavigate()
  const [windowDays, setWindowDays] = useDueWindowParam()
  const [stand, setStand] = useDueStandParam()
  const scope = useDueSiteScope()
  const [followUpRow, setFollowUpRow] = useState<DueRow | null>(null)
  const [reasonRow, setReasonRow] = useState<DueRow | null>(null)
  const [released, setReleased] = useState<ReleasedCalls>({})
  const canFollowUp = canAll(useAccess(), ['vehicle.update'])
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25, initialSorting: DEFAULT_SORTING })
  const { setPagination } = tableState
  const { search } = queryParams
  const listState = useGewaehrleistungDueListState(windowDays, stand, queryParams, scope.siteParam)
  useResetPageOnChange([windowDays, stand, search, scope.siteParam], setPagination)

  const { filteredRows, pageRows } = useDueTableRows(listState, queryParams, tableState.pagination)

  const getReason = useCallback((row: DueRow) => t('gewaehrleistungDue.rowReason', { date: row.warrantyEndsLabel }), [t])
  const getRowContextActions = useDueRowActions(getReason)
  const calls = useMemo(() => ({ released, onChooseReason: setReasonRow }), [released])
  const columns = useDueColumns(canFollowUp, setFollowUpRow, calls, scope.showSiteColumn)

  return (
    <div className="space-y-6">
      <PageHeader className="mb-0" title={t('gewaehrleistungDue.title')} badge={<InfoHint label={t('gewaehrleistungDue.targetInfoAria')}>{t('gewaehrleistungDue.targetInfo')}</InfoHint>}>
        <DueScopeLine name={scope.scopeName} />
      </PageHeader>
      <SiteFilter sites={scope.sites} activeSiteId={scope.activeSiteId} value={scope.siteFilter} onChange={scope.setSiteFilter} />
      <WindowSelect value={windowDays} onChange={setWindowDays} />
      <FollowUpStandFilter value={stand} onChange={setStand} />
      <DataTable
        columns={columns}
        data={pageRows}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_GEWAEHRLEISTUNG_DUE}
        pageCount={Math.max(1, Math.ceil(filteredRows.length / tableState.pagination.pageSize))}
        emptyStateMessage={t(dueEmptyKey(windowDays))}
        searchPlaceholder={t('gewaehrleistungDue.searchPlaceholder')}
        rowBehaviour={{
          getRowHref: (row) => `/vehicles/${row.vehicleId}`,
          getRowAccessibleName: (row) => t('list.rowAria', { vehicle: `${row.vehicle} ${row.vehicleDetail}` }),
          onRowClick: (row) => navigate(`/vehicles/${row.vehicleId}`),
          getRowContextActions,
        }}
        {...tableState}
        {...dueTableProps(listState)}
      />
      <FollowUpRowDialog row={followUpRow} onClose={() => setFollowUpRow(null)} />
      {reasonRow ? (
        <CallReasonDialog
          row={reasonRow}
          onClose={() => setReasonRow(null)}
          onReleased={(saleId, reason) => setReleased((current) => ({ ...current, [saleId]: reason }))}
        />
      ) : null}
    </div>
  )
}
