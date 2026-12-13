import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type WorkshopHoliday,
  useDeleteWorkshopHoliday,
  useImportWorkshopHolidays,
  useWorkshopHolidays,
} from '@/api/workshop'
import { DataTable } from '@/components/data-table/DataTable'
import { SettingsTabPanel } from '@/components/settings/settings-tab-shared'
import { WorkshopCopyFromSite } from '@/components/settings/workshop-copy-from-site'
import { WorkshopHolidayDialog } from '@/components/settings/WorkshopHolidayDialog'
import {
  buildWorkshopHolidayColumns,
  importedHolidaysCoveredUntilYear,
} from '@/components/settings/workshop-hours-holiday-columns'
import { Button } from '@/components/ui/button'
import { useHolidayRows } from '@/components/settings/workshop-holiday-rows'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'

function useHolidayActions(canManage: boolean, t: TFunction<'settings'>) {
  const deleteHolidayMutation = useDeleteWorkshopHoliday()
  const importHolidaysMutation = useImportWorkshopHolidays()

  const handleImportHolidays = async () => {
    if (!canManage) return
    try {
      const result = await importHolidaysMutation.mutateAsync({})
      toast.success(t('workshopHours.toast.importSuccess', { imported: result.imported, skipped: result.skipped }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshopHours.toast.importFailed')))
    }
  }

  const handleDeleteHoliday = async (id: string) => {
    if (!canManage) return
    try {
      await deleteHolidayMutation.mutateAsync(id)
      toast.success(t('workshopHours.toast.holidayDeleted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshopHours.toast.holidayDeleteFailed')))
    }
  }

  return { importPending: importHolidaysMutation.isPending, handleImportHolidays, handleDeleteHoliday }
}

export function WorkshopHolidaysSection({ canManage, timezone }: { canManage: boolean; timezone: string }) {
  const { t } = useTranslation('settings')
  const { data: holidaysResponse, isLoading: isLoadingHolidays } = useWorkshopHolidays()
  const [holidayDialogOpen, setHolidayDialogOpen] = React.useState(false)
  const [editingHoliday, setEditingHoliday] = React.useState<WorkshopHoliday | null>(null)

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })

  const holidays = holidaysResponse?.data ?? []
  const onPageOverflow = React.useCallback(
    (pageIndex: number) => setPagination((previous) => ({ ...previous, pageIndex })),
    [setPagination],
  )
  const { rows, pageCount, closedLabel } = useHolidayRows(holidays, queryParams, t, onPageOverflow)
  const showEmptyImport = !isLoadingHolidays && holidays.length === 0
  const coveredUntilYear = importedHolidaysCoveredUntilYear(holidays)

  const { importPending, handleImportHolidays, handleDeleteHoliday } = useHolidayActions(canManage, t)
  const openCreateHoliday = () => {
    setEditingHoliday(null)
    setHolidayDialogOpen(true)
  }

  const openEditHoliday = (holiday: WorkshopHoliday) => {
    setEditingHoliday(holiday)
    setHolidayDialogOpen(true)
  }
  const holidayColumns = React.useMemo(
    () => buildWorkshopHolidayColumns(t, closedLabel),
    [closedLabel, t],
  )

  const importButton = (
    <Button
      type='button'
      variant='outline'
      disabled={importPending}
      onClick={() => {
        void handleImportHolidays()
      }}
    >
      {importPending
        ? t('workshopHours.holidays.importing')
        : t('workshopHours.holidays.import')}
    </Button>
  )

  return (
    <>
      <SettingsTabPanel
        density="compact"
        title={t('workshopHours.holidays.title')}
        headerActions={
          canManage ? (
            <div className='flex items-center gap-2 max-sm:flex-wrap'>
              <WorkshopCopyFromSite kind='holidays' />
              {showEmptyImport ? null : importButton}
              <Button type='button' onClick={openCreateHoliday}>
                {t('workshopHours.holidays.createButton')}
              </Button>
            </div>
          ) : null
        }
      >
        {coveredUntilYear !== null ? (
          <p className='mb-3 text-sm text-muted-foreground' data-testid='holidays-covered-until'>
            {t('workshopHours.holidays.coveredUntil', { date: `31.12.${coveredUntilYear}` })}
          </p>
        ) : null}
        <DataTable
          columns={holidayColumns}
          emptyState={{
            message: t('workshopHours.holidays.empty'),
            action: canManage ? importButton : undefined,
          }}
          data={rows}
          pageCount={pageCount}
          isLoading={isLoadingHolidays}
          searchPlaceholder={t('workshopHours.holidays.searchPlaceholder')}
          setPagination={setPagination}
          rowBehaviour={{
            onRowClick: canManage ? openEditHoliday : undefined,
            getRowContextActions: canManage
              ? (row) => [
                  {
                    label: t('workshopHours.holidays.delete'),
                    destructive: true,
                    onClick: () => {
                      void handleDeleteHoliday(row.id)
                    },
                  },
                ]
              : undefined,
          }}
          {...tableState}
        />
      </SettingsTabPanel>

      <WorkshopHolidayDialog
        open={holidayDialogOpen}
        onOpenChange={setHolidayDialogOpen}
        holiday={editingHoliday}
        timezone={timezone}
      />
    </>
  )
}
