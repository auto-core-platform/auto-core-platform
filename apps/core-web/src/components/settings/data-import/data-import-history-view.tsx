import { useTranslation } from 'react-i18next'

import { DataTable } from '@/components/data-table/DataTable'
import { Alert, AlertDescription } from '@/components/ui/alert'

import { DataImportRestoreDialog } from './data-import-restore-dialog'
import { DataImportUndoDialog } from './data-import-undo-dialog'
import { useDataImportHistory } from './use-data-import-history'

/** Read-only history of this tenant's imports; opening a row resumes it in the wizard. */
export function DataImportHistoryView({ onOpenJob }: { onOpenJob: (jobId: string) => void }) {
  const { t } = useTranslation('settings')
  const history = useDataImportHistory(onOpenJob)

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-medium">{t('dataImport.history.title')}</h2>
      </div>

      {history.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{t('dataImport.history.loadFailed')}</AlertDescription>
        </Alert>
      ) : null}

      <DataTable
        columns={history.columns}
        data={history.rows}
        pageCount={history.pageCount}
        isLoading={history.isLoading}
        isError={history.isError}
        hasUsableData={history.hasUsableData}
        columnFilters={history.columnFilters}
        setColumnFilters={history.setColumnFilters}
        sorting={history.sorting}
        setSorting={history.setSorting}
        pagination={history.pagination}
        setPagination={history.setPagination}
        rowBehaviour={history.rowBehaviour}
        enableCsvExport={false}
        emptyState={history.isEmpty ? { message: t('dataImport.history.empty') } : undefined}
      />

      <DataImportRestoreDialog jobId={history.restoreJobId} onClose={() => history.setRestoreJobId(null)} />

      <DataImportUndoDialog
        jobId={history.undoJobId}
        open={Boolean(history.undoJobId)}
        onOpenChange={(open) => {
          if (!open) history.setUndoJobId(null)
        }}
      />
    </div>
  )
}
