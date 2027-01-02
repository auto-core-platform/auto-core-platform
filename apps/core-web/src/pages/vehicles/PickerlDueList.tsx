import type { ColumnFiltersState } from '@tanstack/react-table'
import { HuAuConvertButton } from '@/components/vehicles/HuAuConvertButton'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import type { Access } from '@/access/access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPickerlExportAction } from '@/features/actions/customer-vehicle-page-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { DataTable } from '@/components/data-table/DataTable'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { usePickerlDueList } from '@/api/vehicles'
import { PickerlOtherSiteOrderDialog, useOpenPickerlOrder } from '@/components/vehicles/PickerlOtherSiteOrderDialog'
import { triggerBlobDownload } from '@/lib/download'
import { fetchWithAuth } from '@/api/client'
import { RecordPickerlDialog } from '@/components/vehicles/RecordPickerlDialog'
import { pickerlRowContextActions } from '@/components/vehicles/pickerl-row-context-actions'
import { HidePickerlDialog, useUnhidePickerlAction } from '@/components/vehicles/HidePickerlDialog'
import { PickerlCaseSummary } from '@/components/vehicles/PickerlCaseSummary'
import { RecordPickerlContactDialog } from '@/components/vehicles/RecordPickerlContactDialog'
import { useFocusReturnedRow, usePickerlPlanning } from '@/components/vehicles/usePickerlPlanning'
import { PickerlDueUnknownHint } from '@/components/vehicles/PickerlDueUnknownHint'
import { PickerlDueFilters } from '@/components/vehicles/PickerlDueFilters'
import { toPickerlPhoneColumns } from '@/components/vehicles/pickerl-due-phone-card'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  buildPickerlDueColumns,
  buildPickerlDueQueryParams,
  PICKERL_DEFAULT_FILTERS,
  mapPickerlDueRow,
  type PickerlDueRow,
} from '@/components/vehicles/pickerl-due-columns'
import { WorkshopOrderIntakeDialog } from '@/components/workshop/WorkshopOrderIntakeDialog'
import { useAccess } from '@/access/use-access'
import { DASHBOARD_WIDGET_SOURCE_PICKERL_DUE } from '@/features/dashboard-widgets/sources'
import { MAX_VEHICLE_LIST_PAGE_SIZE, VEHICLE_LIST_PAGE_SIZE_OPTIONS } from '@/lib/list-page-size'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { PageHeader } from '@/components/layout/PageHeader'
import { offsetListTableProps } from '@/components/data-table/offset-list-table-props'

function PickerlExportButton({
  queryParams,
  access,
}: {
  queryParams: ReturnType<typeof buildPickerlDueQueryParams>
  access: Access
}) {
  const { t, context } = useInspectionTranslation('vehicles')
  const exportDueCsv = async () => {
    const searchParams = new URLSearchParams()
    if (queryParams.window) searchParams.set('window', queryParams.window.toString())
    if (queryParams.status) searchParams.set('status', queryParams.status)
    if (queryParams.exclude_unknown) searchParams.set('exclude_unknown', queryParams.exclude_unknown)
    if (queryParams.contacted) searchParams.set('contacted', queryParams.contacted)
    if (queryParams.followUp) searchParams.set('followUp', queryParams.followUp)
    if (queryParams.phoneConsent) searchParams.set('phoneConsent', queryParams.phoneConsent)
    if (queryParams.search) searchParams.set('search', queryParams.search)
    if (queryParams.contactedDays) {
      searchParams.set('contactedDays', queryParams.contactedDays.toString())
    }

    const response = await fetchWithAuth(
      `/api/vehicles/pickerl-due/export?${searchParams.toString()}`,
    )
    if (!response.ok) {
      toast.error(t('pickerlDue.exportFailed'))
      return
    }
    const text = await response.text()
    triggerBlobDownload(new Blob([text], { type: 'text/csv' }), context === 'huAu' ? 'hu-au-due.csv' : 'pickerl-due.csv')
  }

  const exportAction = createPickerlExportAction(t)
  useActionParamOpen(ENTITY_ACTION_IDS.vehiclePickerlExport, () => {
    if (exportAction.isAllowed(access)) void exportDueCsv()
  })

  return (
    <RegistryActionButton
      size="lg"
      className="min-h-11"
      action={exportAction}
      record={{}}
      runContext={{ exportCsv: exportDueCsv }}
      access={access}
    />
  )
}

type PickerlDueDialogsProps = {
  recordPickerlVehicle: { id: string; plate: string } | null
  setRecordPickerlVehicle: (vehicle: { id: string; plate: string } | null) => void
  intakeVehicleId: string | null
  setIntakeVehicleId: (id: string | null) => void
  hideVehicle: PickerlDueRow | null
  setHideVehicle: (row: PickerlDueRow | null) => void
  contactVehicle: PickerlDueRow | null
  setContactVehicle: (row: PickerlDueRow | null) => void
  onContactSaved: (row: PickerlDueRow, outcome?: string) => void
}

function PickerlDueDialogs({
  recordPickerlVehicle,
  setRecordPickerlVehicle,
  intakeVehicleId,
  setIntakeVehicleId,
  hideVehicle,
  setHideVehicle,
  contactVehicle,
  setContactVehicle,
  onContactSaved,
}: PickerlDueDialogsProps) {
  return (
    <>
      {recordPickerlVehicle && (
        <RecordPickerlDialog
          vehicleId={recordPickerlVehicle.id}
          plate={recordPickerlVehicle.plate}
          open
          onOpenChange={(open) => !open && setRecordPickerlVehicle(null)}
        />
      )}

      {intakeVehicleId && (
        <WorkshopOrderIntakeDialog
          open={!!intakeVehicleId}
          onOpenChange={(open) => !open && setIntakeVehicleId(null)}
          initialVehicleId={intakeVehicleId}
          pickerlMode
        />
      )}

      {hideVehicle && (
        <HidePickerlDialog
          vehicleId={hideVehicle.id}
          plate={hideVehicle.plate}
          open={!!hideVehicle}
          onOpenChange={(open) => !open && setHideVehicle(null)}
        />
      )}

      {contactVehicle && (
        <RecordPickerlContactDialog
          vehicleId={contactVehicle.id}
          plate={contactVehicle.plate}
          phoneConsentAllowed={contactVehicle.phoneConsentAllowed}
          customerHint={contactVehicle.customerHint}
          summary={<PickerlCaseSummary row={contactVehicle} />}
          open={!!contactVehicle}
          onOpenChange={(open, savedOutcome) => {
            if (!open) setContactVehicle(null)
            onContactSaved(contactVehicle, savedOutcome)
          }}
        />
      )}
    </>
  )
}

type UrlColumnFiltersSetter = React.Dispatch<React.SetStateAction<ColumnFiltersState>>

/**
 * The 30-day default applies only while the URL carries no filter. Edits start from that effective state, so a
 * second filter does not silently drop the visible window. Also loads the count for the "no Pickerl data" hint.
 */
function usePickerlDueDefaults(
  tableQueryParams: Parameters<typeof buildPickerlDueQueryParams>[0],
  columnFilters: ColumnFiltersState,
  setUrlColumnFilters: UrlColumnFiltersSetter,
) {
  const effectiveFilters = columnFilters.length === 0 ? PICKERL_DEFAULT_FILTERS : columnFilters
  const setColumnFilters: UrlColumnFiltersSetter = (updater) => {
    setUrlColumnFilters((current) => {
      const base = current.length === 0 ? PICKERL_DEFAULT_FILTERS : current
      return typeof updater === 'function' ? updater(base) : updater
    })
  }
  const queryParams = buildPickerlDueQueryParams(tableQueryParams, effectiveFilters)
  const pickerlQuery = usePickerlDueList(queryParams)
  const unknownQuery = usePickerlDueList({ status: 'UNKNOWN', page: 1, pageSize: 1 })
  const unknownCount = queryParams.status === 'UNKNOWN' || queryParams.hidden === 'only' ? 0 : (unknownQuery.data?.meta.total ?? 0)
  return { effectiveFilters, setColumnFilters, queryParams, pickerlQuery, unknownCount }
}

type PickerlDueColumnsArgs = {
  huAu: boolean
  hiddenView: boolean
  canManagePickerl: boolean
  emDash: string
  t: Parameters<typeof buildPickerlDueColumns>[0]['t']
  unhide: Parameters<typeof buildPickerlDueColumns>[0]['onUnhide']
  setHideVehicle: (row: PickerlDueRow | null) => void
  setContactVehicle: (row: PickerlDueRow | null) => void
  setRecordPickerlVehicle: (vehicle: { id: string; plate: string } | null) => void
  setIntakeVehicleId: (id: string | null) => void
}

function usePickerlDueColumns(args: PickerlDueColumnsArgs) {
  const { huAu, hiddenView, canManagePickerl, emDash, t, unhide } = args
  const { setHideVehicle, setContactVehicle, setRecordPickerlVehicle, setIntakeVehicleId } = args
  const openOrder = useOpenPickerlOrder()
  const planning = usePickerlPlanning(openOrder.request)
  const { getPlanHref } = planning
  const isPhone = useIsMobile()
  const onRecordPickerl = useCallback(
    (row: PickerlDueRow) => setRecordPickerlVehicle({ id: row.id, plate: row.plate }),
    [setRecordPickerlVehicle],
  )
  const columns = useMemo(() => {
    const all = buildPickerlDueColumns({
      huAu,
      onHide: setHideVehicle,
      onUnhide: unhide,
      t,
      emDash,
      canManagePickerl,
      onRecordContact: setContactVehicle,
      onRecordPickerl,
      onOpenOrder: openOrder.request,
      onCreateOrder: setIntakeVehicleId,
      getPlanHref,
    }).filter((column) => hiddenView || column.id !== 'hidden')
    if (!isPhone) return all
    return toPickerlPhoneColumns(all, { emDash, canManagePickerl, onRecordContact: setContactVehicle, onUnhide: unhide })
  }, [canManagePickerl, emDash, getPlanHref, hiddenView, huAu, isPhone, onRecordPickerl, openOrder.request, setContactVehicle, setHideVehicle, setIntakeVehicleId, t, unhide])
  const phoneCardMenu = isPhone && !huAu
    ? { onRecordPickerl, onOpenOrder: openOrder.request, onCreateOrder: setIntakeVehicleId }
    : undefined
  return { columns, openOrder, planning, phoneCardMenu }
}

/** The table rows; on the way back from the planner the planned row is brought into view. */
function usePickerlDueRows(
  vehicles: Parameters<typeof mapPickerlDueRow>[0][] | undefined,
  emDash: string,
  language: string,
) {
  const rows = useMemo<PickerlDueRow[]>(
    () => (vehicles ?? []).map((vehicle) => mapPickerlDueRow(vehicle, emDash, language)),
    [emDash, language, vehicles],
  )
  useFocusReturnedRow(rows.length > 0)
  return rows
}

export default function PickerlDueList() {
  const { t, i18n, context } = useInspectionTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const navigate = useNavigate()
  const emDash = t('shared.emDash')
  const access = useAccess()
  const canManagePickerl = canRecordVehicleInspection(access)
  const {
    queryParams: tableQueryParams,
    columnFilters,
    setColumnFilters: setUrlColumnFilters,
    setPagination,
    globalFilter,
    setGlobalFilter,
    ...tableState
  } = useDataTableQuery({
    defaultPageSize: 25,
    maxPageSize: MAX_VEHICLE_LIST_PAGE_SIZE,
    initialSorting: [],
  })

  // A new search starts on page 1, so a hit on a later page is not cut off by the old page index.
  const changeSearch: typeof setGlobalFilter = (updater) => {
    setGlobalFilter(updater)
    setPagination((current) => (current.pageIndex === 0 ? current : { ...current, pageIndex: 0 }))
  }

  const { effectiveFilters, setColumnFilters, queryParams, pickerlQuery, unknownCount } = usePickerlDueDefaults(
    tableQueryParams,
    columnFilters,
    setUrlColumnFilters,
  )
  const { data: responseData, isLoading } = pickerlQuery

  const [recordPickerlVehicle, setRecordPickerlVehicle] = useState<{ id: string; plate: string } | null>(null)
  const [intakeVehicleId, setIntakeVehicleId] = useState<string | null>(null)
  const [contactVehicle, setContactVehicle] = useState<PickerlDueRow | null>(null)
  const [hideVehicle, setHideVehicle] = useState<PickerlDueRow | null>(null)
  const unhide = useUnhidePickerlAction()
  const hiddenView = queryParams.hidden === 'only'

  const rows = usePickerlDueRows(responseData?.data, emDash, i18n.language)

  const huAu = context === 'huAu'
  const { columns, openOrder, planning, phoneCardMenu } = usePickerlDueColumns({
    huAu,
    hiddenView,
    canManagePickerl,
    emDash,
    t,
    unhide,
    setHideVehicle,
    setContactVehicle,
    setRecordPickerlVehicle,
    setIntakeVehicleId,
  })

  const getRowContextActions = (row: PickerlDueRow) =>
    pickerlRowContextActions({
      row,
      t,
      onRecordContact: setContactVehicle,
      onHide: setHideVehicle,
      onUnhide: unhide,
      planHref: planning.getPlanHref(row),
      onPlan: navigate,
      phoneCard: phoneCardMenu,
    })

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('pickerlDue.title')}
        description={<ListSiteScopeNote />}
        actions={
          <>
            {huAu ? <HuAuConvertButton access={access} /> : null}
            <PickerlExportButton queryParams={queryParams} access={access} />
          </>
        }
      />

      <PickerlDueFilters
        window={queryParams.window}
        status={queryParams.status}
        contacted={queryParams.contacted}
        contactedDays={queryParams.contactedDays}
        followUp={queryParams.followUp}
        phoneConsent={queryParams.phoneConsent}
        hidden={hiddenView}
        setColumnFilters={setColumnFilters}
        resetPage={() => setPagination((current) => ({ ...current, pageIndex: 0 }))}
      />

      <PickerlDueUnknownHint
        count={unknownCount}
        setColumnFilters={setColumnFilters}
        resetPage={() => setPagination((current) => ({ ...current, pageIndex: 0 }))}
      />

      <DataTable
        columns={columns}
        data={rows}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_PICKERL_DUE}
        saveViewTitle={t('pickerlDue.title')}
        isLoading={isLoading}
        isFetching={pickerlQuery.isFetching}
        isError={pickerlQuery.isError}
        hasUsableData={responseData !== undefined}
        {...offsetListTableProps(pickerlQuery)}
        pageCount={responseData?.meta.pageCount ?? 0}
        pageSizeOptions={VEHICLE_LIST_PAGE_SIZE_OPTIONS}
        enableCsvExport={false}
        rowBehaviour={{
          getRowAccessibleName: (row) => t('pickerlDue.vehicleRowAria', { plate: row.plate }),
          onRowClick: (row) => navigate(`/vehicles/${row.id}`),
          getRowContextActions: canManagePickerl ? getRowContextActions : undefined,
        }}
        columnFilters={effectiveFilters}
        setColumnFilters={setColumnFilters}
        setPagination={setPagination}
        globalFilter={globalFilter}
        setGlobalFilter={changeSearch}
        searchPlaceholder={t('pickerlDue.searchPlaceholder')}
        {...tableState}
      />

      <PickerlDueDialogs
        recordPickerlVehicle={recordPickerlVehicle}
        setRecordPickerlVehicle={setRecordPickerlVehicle}
        intakeVehicleId={intakeVehicleId}
        setIntakeVehicleId={setIntakeVehicleId}
        hideVehicle={hideVehicle}
        setHideVehicle={setHideVehicle}
        contactVehicle={contactVehicle}
        setContactVehicle={setContactVehicle}
        onContactSaved={planning.onContactSaved}
      />

      <PickerlOtherSiteOrderDialog
        order={openOrder.switchOrder}
        pending={openOrder.pending}
        onCancel={openOrder.cancel}
        onConfirm={openOrder.confirm}
      />
    </div>
  )
}
