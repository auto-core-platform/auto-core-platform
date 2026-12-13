import * as React from 'react'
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
  formatHolidayHours,
  importedHolidaysCoveredUntilYear,
} from '@/components/settings/workshop-hours-holiday-columns'
import { Button } from '@/components/ui/button'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'

export function WorkshopHolidaysSection({ canManage, timezone }: { canManage: boolean; timezone: string }) {
  const { t } = useTranslation('settings')
  const { data: holidaysResponse, isLoading: isLoadingHolidays } = useWorkshopHolidays()
  const deleteHolidayMutation = useDeleteWorkshopHoliday()
  const importHolidaysMutation = useImportWorkshopHolidays()
  const [holidayDialogOpen, setHolidayDialogOpen] = React.useState(false)
  const [editingHoliday, setEditingHoliday] = React.useState<WorkshopHoliday | null>(null)

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })

  const filteredHolidays = React.useMemo(() => {
    const holidays = holidaysResponse?.data ?? []
    const term = (queryParams.search ?? '').trim().toLowerCase()
    if (!term) return holidays
    return holidays.filter((holiday) =>
      [
        holiday.name,
        holiday.observedOn,
        holiday.source === 'IMPORTED'
          ? t('workshopHours.holidays.sourceImported')
          : t('workshopHours.holidays.sourceManual'),
        holiday.repeatsAnnually ? t('workshopHours.holidays.yes') : t('workshopHours.holidays.no'),
        formatHolidayHours(holiday, t('workshopHours.holidays.closedLabel')),
      ].some((value) => value.toLowerCase().includes(term)),
    )
  }, [holidaysResponse?.data, queryParams.search, t])

  const closedLabel = t('workshopHours.holidays.closedLabel')
  const showEmptyImport = !isLoadingHolidays && (holidaysResponse?.data.length ?? 0) === 0
  const coveredUntilYear = importedHolidaysCoveredUntilYear(holidaysResponse?.data ?? [])

  const sortedHolidays = React.useMemo(() => {
    const field = queryParams.sortField
    if (!field) return filteredHolidays
    const direction = queryParams.sortDirection === 'desc' ? -1 : 1
    return [...filteredHolidays].sort((left, right) => {
      if (field === 'repeatsAnnually') {
        return direction * (Number(left.repeatsAnnually) - Number(right.repeatsAnnually))
      }
      const leftValue = String(
        field === 'hours' ? formatHolidayHours(left, closedLabel) : left[field as keyof WorkshopHoliday] ?? '',
      )
      const rightValue = String(
        field === 'hours' ? formatHolidayHours(right, closedLabel) : right[field as keyof WorkshopHoliday] ?? '',
      )
      return direction * leftValue.localeCompare(rightValue)
    })
  }, [closedLabel, filteredHolidays, queryParams.sortDirection, queryParams.sortField])

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedHolidays.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)
  const pageStart = (currentPage - 1) * pageSize
  const pagedHolidays = sortedHolidays.slice(pageStart, pageStart + pageSize)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return
    setPagination((previous) => ({ ...previous, pageIndex: pageCount - 1 }))
  }, [pageCount, queryParams.page, setPagination])

  const handleImportHolidays = async () => {
    if (!canManage) return

    try {
      const result = await importHolidaysMutation.mutateAsync({})
      toast.success(
        t('workshopHours.toast.importSuccess', {
          imported: result.imported,
          skipped: result.skipped,
        }),
      )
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

  return (
    <>
      <SettingsTabPanel
        density="compact"
        title={t('workshopHours.holidays.title')}
        headerActions={
          canManage ? (
            <div className='flex items-center gap-2 max-sm:flex-wrap'>
              <WorkshopCopyFromSite kind='holidays' />
              {showEmptyImport ? null : (
                <Button
                  type='button'
                  variant='outline'
                  disabled={importHolidaysMutation.isPending}
                  onClick={() => {
                    void handleImportHolidays()
                  }}
                >
                  {importHolidaysMutation.isPending
                    ? t('workshopHours.holidays.importing')
                    : t('workshopHours.holidays.import')}
                </Button>
              )}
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
            action: canManage ? (
              <Button
                type='button'
                variant='outline'
                disabled={importHolidaysMutation.isPending}
                onClick={() => {
                  void handleImportHolidays()
                }}
              >
                {importHolidaysMutation.isPending
                  ? t('workshopHours.holidays.importing')
                  : t('workshopHours.holidays.import')}
              </Button>
            ) : undefined,
          }}
          data={pagedHolidays}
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
