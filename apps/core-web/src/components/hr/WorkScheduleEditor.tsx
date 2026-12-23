import { useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCreateWorkSchedule,
  useDeleteWorkSchedule,
  useEmployeeWorkSchedule,
  useUpdateWorkSchedule,
  type EmployeeWorkScheduleVersion,
} from '@/api/hr'
import { useMySites } from '@/api/sites'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { TimeField } from '@/components/ui/time-field'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import {
  buildDefaultDays,
  daysFromVersion,
  normalizeDaysForSubmit,
  type ScheduleDayFormState,
  isEndNotAfterStart,
  validateDays,
  weekdaysMissingBreak,
  weekdayLabel,
  DEFAULT_NON_WORKING_DAY,
  DEFAULT_WORKING_DAY,
  isScheduleFormDirty,
  isMoreThanMonthsAhead,
  splitScheduleHistory,
} from '@/components/hr/work-schedule-form'
import { WorkScheduleLeavePreview } from '@/components/hr/WorkScheduleLeavePreview'
import { deleteScheduleVersion, saveScheduleVersion, versionSaveLabel } from '@/components/hr/work-schedule-version-actions'
import { useReportDirty } from '@/components/hr/useReportDirty'
import { WorkScheduleFarFutureDialog } from '@/components/hr/WorkScheduleFarFutureDialog'
import { WorkScheduleUpcomingList } from '@/components/hr/WorkScheduleUpcomingList'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { guardDateSave } from '@/components/ui/date-guard'

export type WorkScheduleEditorProps = {
  employeeId: string
  canEdit: boolean
  defaultEffectiveFrom?: string
  /** Reports whether the editor holds input no save button has stored yet. */
  onDirtyChange?: (dirty: boolean) => void
}

function ScheduleDayRow({
  day,
  canEdit,
  onChange,
  t,
}: {
  day: ScheduleDayFormState
  canEdit: boolean
  onChange: (weekday: number, patch: Partial<ScheduleDayFormState>) => void
  t: TFunction<'hr'>
}) {
  const dayName = weekdayLabel(day.weekday)
  if (!canEdit) {
    return (
      <TableRow>
        <TableCell className='text-sm'>{dayName}</TableCell>
        <TableCell className='text-sm'>{day.isWorking ? t('employees.yes') : t('employees.no')}</TableCell>
        <TableCell className='text-sm'>{day.startTime ?? t('employees.notSet')}</TableCell>
        <TableCell className='text-sm'>{day.endTime ?? t('employees.notSet')}</TableCell>
        <TableCell className='text-sm'>{day.breakMinutes}</TableCell>
      </TableRow>
    )
  }

  const endInvalid = isEndNotAfterStart(day)
  const endErrorId = `schedule-end-error-${day.weekday}`
  return (
    <>
    <TableRow>
      <TableCell className='text-sm'>
        <span aria-hidden className='sm:hidden'>{dayName.slice(0, 2)}</span>
        <span className='max-sm:sr-only'>{dayName}</span>
      </TableCell>
      <TableCell>
        <input
          type='checkbox'
          aria-label={t('workSchedule.workingAria', { day: dayName })}
          checked={day.isWorking}
          onChange={(event) => {
            const isWorking = event.target.checked
            onChange(day.weekday, isWorking
              ? {
                  isWorking: true,
                  startTime: day.startTime ?? DEFAULT_WORKING_DAY.startTime,
                  endTime: day.endTime ?? DEFAULT_WORKING_DAY.endTime,
                  breakMinutes: day.breakMinutes,
                }
              : DEFAULT_NON_WORKING_DAY)
          }}
        />
      </TableCell>
      <TableCell>
        <TimeField
          aria-label={t('workSchedule.startAria', { day: dayName })}
          value={day.startTime ?? ''}
          disabled={!day.isWorking}
          onChange={(time) => onChange(day.weekday, { startTime: time })}
          className='h-8 w-[58px] px-0.5 max-sm:text-sm max-sm:disabled:placeholder:text-transparent sm:w-[84px] sm:px-1.5'
        />
      </TableCell>
      <TableCell>
        <TimeField
          aria-label={t('workSchedule.endAria', { day: dayName })}
          invalid={endInvalid}
          aria-describedby={endInvalid ? endErrorId : undefined}
          value={day.endTime ?? ''}
          disabled={!day.isWorking}
          onChange={(time) => onChange(day.weekday, { endTime: time })}
          className='h-8 w-[58px] px-0.5 max-sm:text-sm max-sm:disabled:placeholder:text-transparent sm:w-[84px] sm:px-1.5'
        />
      </TableCell>
      <TableCell>
        <Input
          type='number'
          min={0}
          step={1}
          aria-label={t('workSchedule.breakAria', { day: dayName })}
          value={day.breakMinutes}
          disabled={!day.isWorking}
          onChange={(event) =>
            onChange(day.weekday, { breakMinutes: Number(event.target.value) })}
          className='h-8 w-[44px] px-0.5 sm:w-[64px] sm:px-1.5'
        />
      </TableCell>
    </TableRow>
    {endInvalid ? (
      <TableRow>
        <TableCell colSpan={5} className='py-1 text-sm text-destructive'>
          <p id={endErrorId} role='alert'>{dayName}: {t('workSchedule.validation.endAfterStartField')}</p>
        </TableCell>
      </TableRow>
    ) : null}
    </>
  )
}

function ScheduleDaysTable({
  days,
  canEdit,
  onChange,
  t,
}: {
  days: ScheduleDayFormState[]
  canEdit: boolean
  onChange: (weekday: number, patch: Partial<ScheduleDayFormState>) => void
  t: TFunction<'hr'>
}) {
  const missingBreakDays = weekdaysMissingBreak(days).map(weekdayLabel)
  return (
    <div className='space-y-2'>
      {missingBreakDays.length > 0 ? (
        <p role='status' data-testid='schedule-break-hint' className='text-sm text-warning'>
          {t('workSchedule.breakHint', { days: missingBreakDays.join(', ') })}
        </p>
      ) : null}
      <div className='rounded-md border max-sm:-mx-2'>
        <Table className='[&_td]:px-0.5 [&_th]:px-0.5 sm:[&_td]:px-1.5 sm:[&_th]:px-1.5'>
          <TableHeader>
            <TableRow>
              <TableHead className='text-xs uppercase whitespace-normal'>{t('workSchedule.table.day')}</TableHead>
              <TableHead className='text-xs uppercase whitespace-normal'>{t('workSchedule.table.working')}</TableHead>
              <TableHead className='text-xs uppercase whitespace-normal'>{t('workSchedule.table.start')}</TableHead>
              <TableHead className='text-xs uppercase whitespace-normal'>{t('workSchedule.table.end')}</TableHead>
              <TableHead className='text-xs uppercase whitespace-normal'>{t('workSchedule.table.breakMin')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((day) => (
              <ScheduleDayRow key={day.weekday} day={day} canEdit={canEdit} onChange={onChange} t={t} />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

export function WorkScheduleEditor({
  employeeId,
  canEdit,
  defaultEffectiveFrom,
  onDirtyChange,
}: WorkScheduleEditorProps) {
  const { t } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const scheduleQuery = useEmployeeWorkSchedule(employeeId)
  const createSchedule = useCreateWorkSchedule(employeeId)
  const updateSchedule = useUpdateWorkSchedule(employeeId)
  const deleteSchedule = useDeleteWorkSchedule(employeeId)
  const sitesQuery = useMySites(canEdit)
  const currentVersion = scheduleQuery.data?.current
  const currentVersionId = currentVersion?.id
  const [correctionDays, setCorrectionDays] = useState<ScheduleDayFormState[]>(buildDefaultDays())
  const [newVersionDays, setNewVersionDays] = useState<ScheduleDayFormState[]>(buildDefaultDays())
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [showNewVersion, setShowNewVersion] = useState(false)
  // Set while a not yet started version is edited in the version panel instead of a new one being created.
  const [editingVersionId, setEditingVersionId] = useState<string | null>(null)
  const [farFutureDate, setFarFutureDate] = useState<string | null>(null)
  // A new version builds on the current one; a planned version being edited builds on itself.
  const hasVersionBase = Boolean(currentVersion) || editingVersionId !== null
  const [siteId, setSiteId] = useState('')
  const [newVersionSiteId, setNewVersionSiteId] = useState('')
  // The form state mirrors the saved version only after the sync effect ran; before that it is not input.
  const [syncedKey, setSyncedKey] = useState<string | null>(null)

  useEffect(() => {
    if (!siteId && !currentVersion && sitesQuery.data?.[0]) setSiteId(sitesQuery.data[0].id)
  }, [siteId, currentVersion, sitesQuery.data])

  useEffect(() => {
    if (!currentVersionId) {
      setCorrectionDays(buildDefaultDays())
      setNewVersionDays(buildDefaultDays())
      setSyncedKey('none')
      return
    }

    const version = scheduleQuery.data?.current
    if (!version || version.id !== currentVersionId) {
      return
    }

    const mappedDays = daysFromVersion(version.days)
    setCorrectionDays(mappedDays)
    setNewVersionDays(mappedDays)
    setSiteId(version.siteId ?? '')
    setNewVersionSiteId(version.siteId ?? '')
    setSyncedKey(currentVersionId)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when employee/version identity changes
  }, [employeeId, currentVersionId])

  useEffect(() => {
    if (!currentVersionId && defaultEffectiveFrom) {
      setEffectiveFrom(defaultEffectiveFrom)
      return
    }
    if (currentVersionId) {
      setEffectiveFrom('')
    }
  }, [currentVersionId, defaultEffectiveFrom])

  const savedDays = useMemo(
    () => (currentVersion ? daysFromVersion(currentVersion.days) : null),
    [currentVersion],
  )
  const dirty = isScheduleFormDirty({
    active: canEdit && syncedKey === (currentVersionId ?? 'none'),
    savedDays,
    savedSiteId: currentVersion?.siteId ?? '',
    correctionDays,
    siteId,
    versionOpen: showNewVersion,
    newVersionDays,
    effectiveFrom,
    defaultEffectiveFrom: defaultEffectiveFrom ?? '',
  })
  useReportDirty(dirty, onDirtyChange)

  const { upcoming, previous } = useMemo(
    () => splitScheduleHistory(scheduleQuery.data?.history ?? [], currentVersion),
    [currentVersion, scheduleQuery.data?.history],
  )

  const updateCorrectionDay = (weekday: number, patch: Partial<ScheduleDayFormState>) => {
    setCorrectionDays((current) =>
      current.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    )
  }

  const updateNewVersionDay = (weekday: number, patch: Partial<ScheduleDayFormState>) => {
    setNewVersionDays((current) =>
      current.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    )
  }

  const openNewVersionPanel = () => {
    setNewVersionDays(correctionDays)
    setNewVersionSiteId(siteId)
    setEffectiveFrom('')
    setEditingVersionId(null)
    setShowNewVersion(true)
  }

  const startEditingVersion = (version: EmployeeWorkScheduleVersion) => {
    setNewVersionDays(daysFromVersion(version.days))
    setNewVersionSiteId(version.siteId ?? '')
    setEffectiveFrom(version.effectiveFrom)
    setEditingVersionId(version.id)
    setShowNewVersion(true)
  }

  const closeVersionPanel = () => {
    setShowNewVersion(false)
    setEditingVersionId(null)
  }

  const handleDeleteVersion = async (version: EmployeeWorkScheduleVersion) => {
    const deleted = await deleteScheduleVersion(version, deleteSchedule.mutateAsync, t)
    if (deleted && version.id === editingVersionId) closeVersionPanel()
  }

  const handleSaveCorrection = async () => {
    if (!currentVersion) return

    const validationError = validateDays(correctionDays)
    if (validationError) {
      toast.error(validationError)
      return
    }

    try {
      await updateSchedule.mutateAsync({
        scheduleId: currentVersion.id,
        data: { days: normalizeDaysForSubmit(correctionDays), siteId: siteId || undefined },
      })
      toast.success(t('workSchedule.toast.updated'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('workSchedule.toast.updateFailed')))
    }
  }

  const handleCreateVersion = async (dateConfirmed = false) => {
    const versionSiteId = hasVersionBase ? newVersionSiteId : siteId
    const validationError = validateDays(newVersionDays)
    if (validationError) {
      toast.error(validationError)
      return
    }

    if (!effectiveFrom) {
      toast.error(t('workSchedule.toast.effectiveDateRequired'))
      return
    }
    if (!versionSiteId) {
      toast.error(t('workSchedule.toast.siteRequired'))
      return
    }

    if (!dateConfirmed && isMoreThanMonthsAhead(effectiveFrom, 12)) {
      setFarFutureDate(effectiveFrom)
      return
    }

    const saved = await saveScheduleVersion(
      { editingVersionId, effectiveFrom, siteId: versionSiteId, days: normalizeDaysForSubmit(newVersionDays) },
      { create: createSchedule.mutateAsync, update: updateSchedule.mutateAsync },
      t,
    )
    if (saved && hasVersionBase) closeVersionPanel()
  }

  if (scheduleQuery.isLoading) {
    return <p className='text-sm text-muted-foreground'>{t('workSchedule.loading')}</p>
  }

  if (scheduleQuery.error) {
    return (
      <p className='text-sm text-destructive'>
        {getErrorMessage(scheduleQuery.error, t('workSchedule.loadFailed'))}
      </p>
    )
  }

  const creatingFirstVersion = canEdit && !currentVersion
  // The new-version form replaces the correction form, so only one save button is visible at a time.
  const versionPanelOpen = canEdit && showNewVersion && hasVersionBase
  const versionSaving = createSchedule.isPending || updateSchedule.isPending

  return (
    <section className='space-y-4' data-testid='work-schedule-editor'>
      <div className='space-y-1'>
        <h4 className='text-sm font-semibold text-foreground'>{t('workSchedule.title')}</h4>
        {currentVersion ? (
          <p className='text-xs text-muted-foreground'>
            {t('workSchedule.currentFrom', { date: formatIsoDateOnly(currentVersion.effectiveFrom) })}
          </p>
        ) : (
          <p className='text-xs text-muted-foreground'>{t('workSchedule.noVersion')}</p>
        )}
      </div>

      {versionPanelOpen ? null : currentVersion ? (
        <>
        {canEdit ? <div className='space-y-2'>
          <Label htmlFor='schedule-site'>{t('workSchedule.siteAssignment')}</Label>
          <select id='schedule-site' aria-label={t('workSchedule.siteAssignment')} value={siteId} onChange={(event) => setSiteId(event.target.value)} className='h-10 rounded-md border px-3 text-base md:text-sm'>
            <option value=''>{t('workSchedule.selectSite')}</option>
            {(sitesQuery.data ?? []).map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </div> : (
          <p className='text-sm text-muted-foreground'>
            {t('workSchedule.siteLabel', {
              name:
                sitesQuery.data?.find((site) => site.id === currentVersion.siteId)?.name ??
                t('workSchedule.notAssigned'),
            })}
          </p>
        )}
        <ScheduleDaysTable
          t={t}
          days={correctionDays}
          canEdit={canEdit}
          onChange={updateCorrectionDay}
        />
        </>
      ) : creatingFirstVersion ? (
        <div className='space-y-4' data-testid='first-schedule-version'>
          <div className='space-y-2'>
            <Label htmlFor='schedule-site'>{t('workSchedule.siteAssignment')}</Label>
            <select id='schedule-site' aria-label={t('workSchedule.siteAssignment')} value={siteId} onChange={(event) => setSiteId(event.target.value)} className='h-10 rounded-md border px-3 text-base md:text-sm'>
              <option value=''>{t('workSchedule.selectSite')}</option>
              {(sitesQuery.data ?? []).map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='schedule-effective-from'>{t('workSchedule.effectiveFrom')}</Label>
            <DateField id='schedule-effective-from' value={effectiveFrom} onChange={setEffectiveFrom} />
          </div>
          <ScheduleDaysTable t={t} days={newVersionDays} canEdit onChange={updateNewVersionDay} />
          <Button
            type='button'
            size='sm'
            disabled={createSchedule.isPending}
            onClick={guardDateSave(() => handleCreateVersion())}
          >
            {createSchedule.isPending ? t('workSchedule.creating') : t('workSchedule.createVersion')}
          </Button>
        </div>
      ) : (
        <ScheduleDaysTable t={t} days={buildDefaultDays()} canEdit={false} onChange={() => undefined} />
      )}

      {canEdit && currentVersion && !versionPanelOpen ? (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            size='sm'
            disabled={updateSchedule.isPending}
            onClick={guardDateSave(handleSaveCorrection)}
          >
            {updateSchedule.isPending ? t('workSchedule.saving') : t('workSchedule.saveCorrection')}
          </Button>
          <Button type='button' size='sm' variant='outline' onClick={openNewVersionPanel}>
            {t('workSchedule.newVersion')}
          </Button>
        </div>
      ) : null}

      {versionPanelOpen ? (
        <div className='space-y-4 rounded-md border border-dashed p-4' data-testid='new-schedule-version'>
          <div className='space-y-2'>
            <Label htmlFor='schedule-new-version-site'>{t(editingVersionId ? 'workSchedule.siteAssignment' : 'workSchedule.newVersionSite')}</Label>
            <select id='schedule-new-version-site' aria-label={t('workSchedule.newVersionSiteAria')} value={newVersionSiteId} onChange={(event) => setNewVersionSiteId(event.target.value)} className='h-10 rounded-md border px-3 text-base md:text-sm'>
              <option value=''>{t('workSchedule.selectSite')}</option>
              {(sitesQuery.data ?? []).map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select>
          </div>
          <div className='space-y-2'>
            <Label htmlFor='schedule-new-effective-from'>{t('workSchedule.effectiveFrom')}</Label>
            <DateField id='schedule-new-effective-from' value={effectiveFrom} onChange={setEffectiveFrom} />
          </div>
          <ScheduleDaysTable t={t} days={newVersionDays} canEdit onChange={updateNewVersionDay} />
          <WorkScheduleLeavePreview employeeId={employeeId} effectiveFrom={effectiveFrom} siteId={newVersionSiteId} days={newVersionDays} scheduleId={editingVersionId} />
          <div className='flex flex-wrap gap-2'>
            <Button
              type='button'
              size='sm'
              disabled={versionSaving}
              onClick={guardDateSave(() => handleCreateVersion())}
            >
              {versionSaveLabel(t, versionSaving, editingVersionId !== null)}
            </Button>
            <Button type='button' size='sm' variant='outline' onClick={closeVersionPanel}>
              {t('workSchedule.hideNewVersion')}
            </Button>
          </div>
        </div>
      ) : null}

      <WorkScheduleUpcomingList
        versions={upcoming}
        canEdit={canEdit}
        busy={deleteSchedule.isPending || versionSaving}
        onEdit={startEditingVersion}
        onDelete={(version) => void handleDeleteVersion(version)}
      />

      {previous.length > 0 ? (
        <div className='space-y-2'>
          <p className='text-sm font-medium text-foreground'>{t('workSchedule.previousVersions')}</p>
          <ul className='space-y-1 text-sm text-muted-foreground'>
            {previous.map((version) => (
              <li key={version.id}>{t('workSchedule.fromDate', { date: formatIsoDateOnly(version.effectiveFrom) })}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <WorkScheduleFarFutureDialog
        date={farFutureDate}
        onCancel={() => setFarFutureDate(null)}
        onConfirm={() => {
          setFarFutureDate(null)
          void handleCreateVersion(true)
        }}
      />
    </section>
  )
}
