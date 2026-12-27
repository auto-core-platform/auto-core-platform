import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  type HolidayLeaveRecalc,
  type UpdateWorkshopSettingsPayload,
  type WorkshopHoliday,
  type WorkshopSettingsResponse,
  useDeleteWorkshopHoliday,
  useImportWorkshopHolidays,
  useUpdateWorkshopSettings,
  useWorkshopHolidays,
  useWorkshopSettings,
} from '@/api/workshop'
import { useCalendarImpactGuard } from '@/components/settings/calendar-impact-guard'
import {
  bringSettingsForm,
  bringSettingsPayload,
  type BringSettingsValues,
  WorkshopBringSettingsFields,
} from '@/components/settings/workshop-bring-settings-fields'
import { WorkshopCopyFromSite } from '@/components/settings/workshop-copy-from-site'
import { DataTable } from '@/components/data-table/DataTable'
import { toastLeaveRecalc } from '@/components/settings/holiday-leave-recalc-toast'
import { WorkshopHolidayDialog } from '@/components/settings/WorkshopHolidayDialog'
import { useHolidayRows } from '@/components/settings/workshop-holiday-rows'
import {
  buildWorkshopHolidayColumns,
  importedHolidaysCoveredUntilYear,
} from '@/components/settings/workshop-hours-holiday-columns'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { filterUpcomingHolidays } from '@/components/settings/workshop-holiday-upcoming'
import {
  commitSettingsTabMutation,
  SettingsLoadFailedState,
  SettingsSubmitRow,
  SettingsTabLoadingState,
  SettingsTabPanel,
} from '@/components/settings/settings-tab-shared'
import {
  applyToWeekdays,
  isBreakInvalid,
  WorkshopHoursBreak,
} from '@/components/settings/workshop-hours-break'
import { Button } from '@/components/ui/button'
import { formatLocalDateInZone } from '@/lib/format'
import { Checkbox } from '@/components/ui/checkbox'
import { TimeField } from '@/components/ui/time-field'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useHolidayRowBehaviour } from '@/components/settings/use-holiday-row-behaviour'
import { WorkshopTimezoneField } from '@/components/settings/workshop-timezone-field'
import { HolidayRegionFields } from '@/components/settings/holiday-region-fields'

type WeekdayNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7

const SLOT_MINUTES = [15, 30, 60] as const

type OpeningHourFormRow = {
  weekday: number
  isClosed: boolean
  openTime: string
  closeTime: string
  breakStart: string
  breakEnd: string
}

type SettingsFormState = {
  timezone: string
  slotMinutes: 15 | 30 | 60
  holidayCountryIso: string
  holidaySubdivisionCode: string
  openingHours: OpeningHourFormRow[]
} & BringSettingsValues

function normalizeTimeValue(value: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(value)
  return match ? `${match[1]}:${match[2]}` : value
}

function settingsToFormState(settings: WorkshopSettingsResponse): SettingsFormState {
  return {
    timezone: settings.timezone,
    slotMinutes: settings.slotMinutes,
    holidayCountryIso: settings.holidayCountryIso,
    holidaySubdivisionCode: settings.holidaySubdivisionCode ?? '',
    ...bringSettingsForm(settings),
    openingHours: settings.openingHours.map((hour) => ({
      weekday: hour.weekday,
      isClosed: hour.isClosed,
      openTime: normalizeTimeValue(hour.openTime),
      closeTime: normalizeTimeValue(hour.closeTime),
      breakStart: hour.breakStart ? normalizeTimeValue(hour.breakStart) : '',
      breakEnd: hour.breakEnd ? normalizeTimeValue(hour.breakEnd) : '',
    })),
  }
}

export function WorkshopHoursSettingsPanel() {
  const { t } = useTranslation('settings')
  const access = useAccess()
  const canManage = can(access, 'workshop.settings.update')

  const {
    data: settings,
    isLoading: isLoadingSettings,
    isError: isSettingsError,
    refetch: refetchSettings,
  } = useWorkshopSettings()
  const updateSettingsMutation = useUpdateWorkshopSettings()

  const [formState, setFormState] = React.useState<SettingsFormState | null>(null)
  const impactGuard = useCalendarImpactGuard(settings)

  React.useEffect(() => {
    if (!settings || formState) return
    setFormState(settingsToFormState(settings))
  }, [formState, settings])

  const updateOpeningHour = (
    weekday: number,
    patch: Partial<OpeningHourFormRow>,
  ) => {
    setFormState((previous) => {
      if (!previous) return previous
      return {
        ...previous,
        openingHours: previous.openingHours.map((row) =>
          row.weekday === weekday ? { ...row, ...patch } : row,
        ),
      }
    })
  }

  const persistSettings = (payload: UpdateWorkshopSettingsPayload) => async () => {
    let leaveRecalc: HolidayLeaveRecalc | undefined
    await commitSettingsTabMutation({
      mutateAsync: updateSettingsMutation.mutateAsync,
      payload,
      onSaved: (saved) => {
        setFormState(settingsToFormState(saved))
        leaveRecalc = saved.leaveRecalc
      },
      successMessage: t('workshopHours.toast.saved'),
      failureMessage: t('workshopHours.toast.saveFailed'),
    })
    // After the "saved" toast, so the count is the toast in front.
    toastLeaveRecalc(t, leaveRecalc)
  }

  const handleSaveSettings = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!formState || !canManage) return

    for (const hour of formState.openingHours) {
      if (!hour.isClosed && hour.closeTime <= hour.openTime) {
        toast.error(
          t('workshopHours.toast.closeTimeInvalid', {
            day: t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`),
          }),
        )
        return
      }
    }

    const invalidBreak = formState.openingHours.find(isBreakInvalid)
    if (invalidBreak) {
      toast.error(
        t('workshopHours.toast.breakInvalid', {
          day: t(`workshopHours.weekdays.${invalidBreak.weekday as WeekdayNumber}`),
        }),
      )
      return
    }

    const payload: UpdateWorkshopSettingsPayload = {
      timezone: formState.timezone.trim(),
      slotMinutes: formState.slotMinutes,
      holidayCountryIso: formState.holidayCountryIso.trim().toUpperCase(),
      holidaySubdivisionCode: formState.holidaySubdivisionCode.trim() || null,
      ...bringSettingsPayload(formState),
      openingHours: formState.openingHours.map((hour) => ({
        weekday: hour.weekday,
        isClosed: hour.isClosed,
        openTime: normalizeTimeValue(hour.openTime),
        closeTime: normalizeTimeValue(hour.closeTime),
        breakStart: !hour.isClosed && hour.breakStart ? normalizeTimeValue(hour.breakStart) : null,
        breakEnd: !hour.isClosed && hour.breakEnd ? normalizeTimeValue(hour.breakEnd) : null,
      })),
    }

    await impactGuard.run({ openingHours: payload.openingHours }, persistSettings(payload))
  }

  if (isSettingsError) {
    return (
      <SettingsLoadFailedState
        message={t('workshopHours.loadFailed')}
        onRetry={() => void refetchSettings()}
      />
    )
  }

  if (isLoadingSettings || !formState) {
    return (
      <SettingsTabLoadingState />
    )
  }

  return (
    <div className='space-y-8'>
      <form onSubmit={handleSaveSettings} className='space-y-6'>
        <SettingsTabPanel
          title={t('workshopHours.title')}
          headerActions={canManage ? <WorkshopCopyFromSite
              kind='hours'
              onHoursCopied={(copied) => setFormState(settingsToFormState(copied))}
            /> : null}
        >
          <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-4'>
            <WorkshopTimezoneField
              value={formState.timezone}
              disabled={!canManage}
              onChange={(timezone) => {
                setFormState((previous) => (previous ? { ...previous, timezone } : previous))
              }}
            />

            <div className='space-y-2'>
              <Label htmlFor='workshop-slot-minutes'>{t('workshopHours.slotMinutes')}</Label>
              <Select
                value={String(formState.slotMinutes)}
                disabled={!canManage}
                onValueChange={(value) => {
                  setFormState((previous) =>
                    previous
                      ? { ...previous, slotMinutes: Number(value) as 15 | 30 | 60 }
                      : previous,
                  )
                }}
              >
                <SelectTrigger id='workshop-slot-minutes'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLOT_MINUTES.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {t('workshopHours.slotMinutesOption', { minutes })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <HolidayRegionFields
              country={formState.holidayCountryIso}
              region={formState.holidaySubdivisionCode}
              disabled={!canManage}
              onChange={(holidayCountryIso, holidaySubdivisionCode) => {
                setFormState((previous) =>
                  previous ? { ...previous, holidayCountryIso, holidaySubdivisionCode } : previous,
                )
              }}
            />
            <WorkshopBringSettingsFields
              value={formState}
              disabled={!canManage}
              onChange={(patch) => setFormState((previous) => (previous ? { ...previous, ...patch } : previous))}
            />
          </div>

          <div className='space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 className='text-sm font-medium'>{t('workshopHours.weekdaysTitle')}</h3>
              {canManage ? (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='max-sm:min-h-11'
                  onClick={() => {
                    setFormState((previous) =>
                      previous
                        ? { ...previous, openingHours: applyToWeekdays(previous.openingHours, 1) }
                        : previous,
                    )
                  }}
                >
                  {t('workshopHours.copyToWeekdays')}
                </Button>
              ) : null}
            </div>
            <div className='space-y-2'>
              {formState.openingHours.map((hour) => (
                <div key={hour.weekday} className='space-y-2 border rounded-md p-3'>
                <div className='grid gap-3 items-center md:grid-cols-[140px_120px_1fr_1fr]'>
                  <span className='text-sm font-medium'>{t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`)}</span>
                  <Label className='flex max-sm:min-h-11 cursor-pointer items-center gap-2'>
                    <Checkbox
                      id={`weekday-closed-${hour.weekday}`}
                      aria-label={t('workshopHours.closedAria', { day: t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`) })}
                      checked={hour.isClosed}
                      disabled={!canManage}
                      onCheckedChange={(checked) => {
                        updateOpeningHour(hour.weekday, { isClosed: checked === true })
                      }}
                    />
                    {t('workshopHours.closed')}
                  </Label>
                  <TimeField
                    aria-label={t('workshopHours.openTimeAria', { day: t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`) })}
                    value={hour.openTime}
                    disabled={!canManage || hour.isClosed}
                    onChange={(time) => {
                      updateOpeningHour(hour.weekday, { openTime: time })
                    }}
                  />
                  <TimeField
                    aria-label={t('workshopHours.closeTimeAria', { day: t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`) })}
                    value={hour.closeTime}
                    disabled={!canManage || hour.isClosed}
                    onChange={(time) => {
                      updateOpeningHour(hour.weekday, { closeTime: time })
                    }}
                  />
                </div>
                  <WorkshopHoursBreak
                    day={t(`workshopHours.weekdays.${hour.weekday as WeekdayNumber}`)}
                    row={hour}
                    disabled={!canManage}
                    onChange={(patch) => {
                      updateOpeningHour(hour.weekday, patch)
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {canManage ? (
            <SettingsSubmitRow
              pending={updateSettingsMutation.isPending}
              label={t('workshopHours.saveHours')}
            />
          ) : null}
        </SettingsTabPanel>
      </form>

      <WorkshopHolidaysSection
        canManage={canManage}
        timezone={formState.timezone}
        countryIso={settings?.holidayCountryIso ?? formState.holidayCountryIso}
        unsavedRegion={hasUnsavedRegion(formState, settings)}
      />
      {impactGuard.dialog}
    </div>
  )
}

/** AUT-3436: the import uses the stored country and region, so they must match what is on screen. */
function hasUnsavedRegion(form: SettingsFormState, saved: WorkshopSettingsResponse | undefined): boolean {
  if (!saved) return false
  return (
    form.holidayCountryIso !== saved.holidayCountryIso ||
    form.holidaySubdivisionCode !== (saved.holidaySubdivisionCode ?? '')
  )
}

/** Stored-but-all-past lists say so instead of claiming nothing is stored, and offer no second import. */
function holidayEmptyState(t: TFunction<'settings'>, importAction: React.ReactNode, nothingStored: boolean) {
  return {
    message: t(nothingStored ? 'workshopHours.holidays.empty' : 'workshopHours.holidays.noUpcoming'),
    action: importAction,
  }
}

function useHolidayActions(canManage: boolean, t: TFunction<'settings'>) {
  const deleteHolidayMutation = useDeleteWorkshopHoliday()
  const importHolidaysMutation = useImportWorkshopHolidays()

  const handleImportHolidays = async () => {
    if (!canManage) return
    try {
      const result = await importHolidaysMutation.mutateAsync({})
      toast.success(t('workshopHours.toast.importSuccess', { imported: result.imported, removed: result.removed, skipped: result.skipped }))
      toastLeaveRecalc(t, result)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshopHours.toast.importFailed')))
    }
  }

  const handleDeleteHoliday = async (id: string) => {
    if (!canManage) return
    try {
      const result = await deleteHolidayMutation.mutateAsync(id)
      toast.success(t('workshopHours.toast.holidayDeleted'))
      toastLeaveRecalc(t, result)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('workshopHours.toast.holidayDeleteFailed')))
    }
  }

  return { importPending: importHolidaysMutation.isPending, handleImportHolidays, handleDeleteHoliday }
}

function HolidayImportButton({
  pending,
  unsavedRegion,
  onImport,
}: {
  pending: boolean
  unsavedRegion: boolean
  onImport: () => void
}) {
  const { t } = useTranslation('settings')
  const blockedReason = unsavedRegion ? t('workshopHours.holidays.importNeedsSave') : null
  return (
    <div className='flex flex-col items-center gap-1'>
      <Button
        type='button'
        variant='outline'
        className='max-sm:min-h-11'
        disabled={pending || unsavedRegion}
        aria-describedby={disabledReasonDescribedBy('holiday-import-reason', blockedReason)}
        onClick={onImport}
      >
        {pending
          ? t('workshopHours.holidays.importing')
          : t('workshopHours.holidays.import')}
      </Button>
      <DisabledReason id='holiday-import-reason' reason={blockedReason} />
    </div>
  )
}

function WorkshopHolidaysSection({
  canManage,
  timezone,
  countryIso,
  unsavedRegion,
}: {
  canManage: boolean
  timezone: string
  countryIso: string
  unsavedRegion: boolean
}) {
  const { t, i18n } = useTranslation('settings')
  const { data: holidaysResponse, isLoading: isLoadingHolidays } = useWorkshopHolidays()
  const [holidayDialogOpen, setHolidayDialogOpen] = React.useState(false)
  const [editingHoliday, setEditingHoliday] = React.useState<WorkshopHoliday | null>(null)

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })

  const allHolidays = React.useMemo(() => holidaysResponse?.data ?? [], [holidaysResponse?.data])
  const [showPastHolidays, setShowPastHolidays] = React.useState(false)
  const today = formatLocalDateInZone(new Date(), timezone)
  const holidays = React.useMemo(
    () => filterUpcomingHolidays(allHolidays, today, showPastHolidays),
    [allHolidays, showPastHolidays, today],
  )
  const onPageOverflow = React.useCallback(
    (pageIndex: number) => setPagination((previous) => ({ ...previous, pageIndex })),
    [setPagination],
  )
  const { rows, pageCount, closedLabel } = useHolidayRows(holidays, queryParams, t, countryIso, onPageOverflow)
  const showEmptyImport = !isLoadingHolidays && allHolidays.length === 0
  const coveredUntilYear = importedHolidaysCoveredUntilYear(allHolidays)

  const { importPending, handleImportHolidays, handleDeleteHoliday } = useHolidayActions(canManage, t)
  const openCreateHoliday = () => {
    setEditingHoliday(null)
    setHolidayDialogOpen(true)
  }

  const openEditHoliday = React.useCallback((holiday: WorkshopHoliday) => {
    setEditingHoliday(holiday)
    setHolidayDialogOpen(true)
  }, [])
  const rowBehaviour = useHolidayRowBehaviour({
    rows,
    canManage,
    t,
    onEdit: openEditHoliday,
    onDelete: (id) => void handleDeleteHoliday(id),
  })
  const holidayColumns = React.useMemo(
    () => buildWorkshopHolidayColumns(t, closedLabel, countryIso),
    [closedLabel, countryIso, t],
  )

  const importButton = (
    <HolidayImportButton
      pending={importPending}
      unsavedRegion={unsavedRegion}
      onImport={() => void handleImportHolidays()}
    />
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
            {t('workshopHours.holidays.coveredUntil', { date: formatIsoDateOnlyLocalized(`${coveredUntilYear}-12-31`, i18n.language) })}
          </p>
        ) : null}
        <div className='flex min-h-11 items-center gap-3'>
          <Checkbox
            id='workshop-holidays-show-past'
            checked={showPastHolidays}
            onCheckedChange={(value) => {
              setShowPastHolidays(value === true)
              setPagination((previous) => ({ ...previous, pageIndex: 0 }))
            }}
            className='h-5 w-5'
          />
          <Label htmlFor='workshop-holidays-show-past'>{t('workshopHours.holidays.showPast')}</Label>
        </div>
        <DataTable
          columns={holidayColumns}
          emptyState={holidayEmptyState(t, showEmptyImport && canManage ? importButton : undefined, showEmptyImport)}
          data={rows}
          pageCount={pageCount}
          isLoading={isLoadingHolidays}
          searchPlaceholder={t('workshopHours.holidays.searchPlaceholder')}
          setPagination={setPagination}
          rowBehaviour={rowBehaviour}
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
