import { useCallback, useEffect, useMemo, useRef } from 'react'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchWithAuth } from '@/api/client'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createTyreStorageListActions } from '@/features/actions/tyre-set-row-actions'
import { TyreLabelScanButton } from '@/features/tyre-qr/TyreLabelScanButton'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { triggerBlobDownload } from '@/lib/download'
import { TyreSetEinlagernFlow } from '@/features/tyre-storage/TyreSetEinlagernFlow'
import { toast } from 'sonner'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { useTyreFeeColumn } from '@/features/tyre-storage/use-tyre-fee-column'
import { createTyreStorageListColumns } from '@/features/tyre-storage/tyre-storage-list-columns'
import {
  exportDueTyreSetsCsv,
  tyreStorageExportFailedMessage,
} from '@/features/tyre-storage/tyre-storage-list-export'
import { DataTable } from '@/components/data-table/DataTable'
import { TyreStorageListResults } from '@/features/tyre-storage/TyreStorageListResults'
import { TyreStorageListFilters } from '@/features/tyre-storage/TyreStorageListFilters'
import { useTyreStorageListPage } from './useTyreStorageListPage'
import { useListReturnPosition } from '@/hooks/useListReturnPosition'

export default function TyreStorageListPage() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const navigate = useNavigate()
  const emDash = t('shared.emDash')
  const {
    search,
    setSearch,
    viewMode,
    setViewMode,
    season,
    setSeason,
    status,
    setStatus,
    locationId,
    setLocationId,
    customerFilter,
    setCustomerFilter,
    dueFrom,
    setDueFrom,
    dueTo,
    setDueTo,
    fee,
    setFee,
    createOpen,
    setCreateOpen,
    storageLocations,
    rows,
    isLoading,
    tableState,
    tableProps,
    pageSizeOptions,
    dueCount,
    access,
  } = useTyreStorageListPage()

  const listRef = useRef<HTMLDivElement | null>(null)
  useListReturnPosition(listRef, rows.length > 0)
  const feeColumn = useTyreFeeColumn(fee, access)
  const columns = useMemo(
    () => createTyreStorageListColumns({ t, emDash, viewMode, feeCell: feeColumn.feeCell }),
    [emDash, viewMode, t, feeColumn.feeCell],
  )

  const exportDueCsv = useCallback(async () => {
    await exportDueTyreSetsCsv(
      {
        fetchExport: () =>
          fetchWithAuth('/api/tyre-sets/due-for-swap/export', {
            headers: {
              'Accept-Language': i18n.language.split('-')[0] === 'en' ? 'en' : 'de',
            },
            timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
          }),
        downloadBlob: triggerBlobDownload,
        showExportFailed: (message) => toast.error(message),
      },
      tyreStorageExportFailedMessage(t),
    )
  }, [t])

  const [exportAction, createAction, showAllAction, showDueAction] = useMemo(
    () => createTyreStorageListActions(t, dueCount),
    [dueCount, t],
  )

  const actionRecord = useMemo(() => ({ dueCount }), [dueCount])
  const actionContext = useMemo(
    () => ({
      exportDueCsv,
      openCreate: () => setCreateOpen(true),
      setViewMode,
    }),
    [exportDueCsv, setCreateOpen, setViewMode],
  )
  const listActions = useMemo(
    () => [exportAction, createAction, showAllAction, showDueAction],
    [createAction, exportAction, showAllAction, showDueAction],
  )
  const dispatchListAction = useCallback((actionId: string) => {
    const action = listActions.find((item) => item.id === actionId)
    if (!action || !action.isAllowed(access)) return false
    executeEntityAction(action, actionRecord, actionContext)
    return true
  }, [access, actionContext, actionRecord, listActions])
  useActionParamDispatch(dispatchListAction)

  return (
    <div ref={listRef} className="space-y-6 [&_[data-returned]]:bg-primary/10">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('tyreStorage.list.title')}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <TyreLabelScanButton access={access} />
          <RegistryActionButton
            action={exportAction}
            record={actionRecord}
            runContext={actionContext}
            access={access}
            variant="outline"
            size="lg"
            className="min-h-11"
          />
          <RegistryActionButton
            action={createAction}
            record={actionRecord}
            runContext={actionContext}
            access={access}
            variant="default"
            size="lg"
            className="min-h-11"
          />
        </div>
      </div>

      <TyreStorageListFilters
        viewMode={viewMode}
        search={search}
        onSearchChange={setSearch}
        season={season}
        onSeasonChange={setSeason}
        status={status}
        onStatusChange={setStatus}
        locationId={locationId}
        onLocationIdChange={setLocationId}
        customerFilter={customerFilter}
        onCustomerFilterChange={setCustomerFilter}
        dueFrom={dueFrom}
        onDueFromChange={setDueFrom}
        dueTo={dueTo}
        onDueToChange={setDueTo}
        fee={fee}
        onFeeChange={setFee}
        storageLocations={storageLocations}
      />

      <div className="flex flex-wrap gap-2">
        <RegistryActionButton
          action={showAllAction}
          record={actionRecord}
          runContext={actionContext}
          access={access}
          variant={viewMode === 'all' ? 'default' : 'outline'}
          showIcon={false}
          className="min-h-11"
        />
        <RegistryActionButton
          action={showDueAction}
          record={actionRecord}
          runContext={actionContext}
          access={access}
          variant={viewMode === 'due' ? 'default' : 'outline'}
          showIcon={false}
          className="min-h-11"
        />
      </div>

      <TyreStorageListResults viewMode={viewMode} rows={rows} isLoading={isLoading}>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={isLoading}
          rowBehaviour={{
            onRowClick: (row) => navigate(APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', row.id)),
          }}
          {...tableState}
          {...tableProps}
          pageSizeOptions={pageSizeOptions}
          enableCsvExport={false}
          hideSearch
        />
      </TyreStorageListResults>

      <TyreSetEinlagernFlow
        open={createOpen}
        onOpenChange={setCreateOpen}
        customerId={customerFilter?.id}
      />
      {feeColumn.dialog}
    </div>
  )
}
