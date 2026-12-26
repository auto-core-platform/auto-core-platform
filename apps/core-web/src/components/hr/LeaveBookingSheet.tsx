import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import {
  type CreateEmployeeLeavePayload,
  type CreateLeavePayload,
  type LeaveRequest,
  useCreateEmployeeLeave,
  useCreateLeave,
} from '@/api/hr'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { LeaveBookingEditForm } from '@/components/hr/LeaveBookingEditForm'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { HrLeaveSheetCancel } from '@/features/actions/hr-actions'
import { LeaveStatusBadge } from '@/components/hr/LeaveStatusBadge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { LeaveBookingPreview, useLeaveBookingPreview } from '@/components/hr/LeaveBookingPreview'
import { MissingHolidaysHint } from '@/components/hr/MissingHolidaysHint'
import { LeaveDateRangeFields } from '@/components/hr/LeaveDateRangeFields'
import {
  type LeaveDayPart,
  LeaveDayPartField,
  dayPartLabelKey,
  dayPartPayload,
  effectiveDayPart,
} from '@/components/hr/leave-day-part'
import { LeaveYearSplitHint } from '@/components/hr/LeaveYearSplitHint'
import { SickInterruptionOffer } from '@/components/hr/SickInterruptionOffer'
import { type SickInterruptionState, useSickInterruption } from './useSickInterruption'
import { LeavePlannedOrdersHint } from '@/components/hr/LeavePlannedOrdersHint'
import { useLeavePlannedOrders } from './useLeavePlannedOrders'
import { useLeaveBookedToast } from './useLeaveBookedToast'
import { formatIsoDateOnly, formatLocalDateInZone } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { leaveErrorInterpolation } from './leave-booking-error'
import {
  BOOKABLE_LEAVE_TYPES,
  DEFAULT_LEAVE_TYPE,
  type BookableLeaveType,
  deductsLeave,
  leaveTypeClass,
  leaveTypeLabelKey,
} from './leave-type'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

function hrT(key: string): string {
  const t = i18n.getFixedT(i18n.language, 'hr') as (k: string) => string
  return t(key)
}

/** `averageWorkdayMinutes` turns charged minutes into days; unknown (missing) keeps minutes. */
export type LeaveEmployee = Pick<Employee, 'id' | 'name' | 'role'> & {
  averageWorkdayMinutes?: number
  /** Remaining leave of the current balance year (from the employee list). */
  remainingLeave?: { minutes: number; year: number }
}

const DEFAULT_TIMEZONE = 'UTC'

export type LeaveBookingSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  employee: LeaveEmployee
  employees: LeaveEmployee[]
  initialEmployeeId?: string
  initialStartOn?: string
  initialEndOn?: string
  timezone?: string
  booking?: LeaveRequest | null
  /** Registry cancel action for the shown booking (same path as row menu and Cmd+K). */
  cancel?: HrLeaveSheetCancel
  /** Toast action "show": jump the calendar to the booked month (YYYY-MM). */
  onShowMonth?: (month: string) => void
  /** Tenant setting: a self-booking is an open request until a manager approves it. */
  requiresApproval?: boolean
}

type LeaveFormState = {
  employeeId: string
  startOn: string
  endOn: string
  note: string
  leaveType: BookableLeaveType
  dayPart: LeaveDayPart
}

/** The booking dialog opens on its first field, not on "Close" or a header button. */
function focusFirstField(event: Event) {
  const form = document.getElementById('leave-booking-form')
  const first = form?.querySelector<HTMLElement>('select, input:not([type=hidden]), textarea')
  if (!first) return
  event.preventDefault()
  first.focus()
}

function sheetContentProps(booking: LeaveRequest | null | undefined) {
  if (booking) return { 'data-table-row': 'true', 'data-row-id': booking.id }
  return { onOpenAutoFocus: focusFirstField }
}

function LeaveBookHeader({ isManager, t }: { isManager: boolean; t: TFunction<'hr'> }) {
  return (
    <SheetHeader className='mb-6 flex-row items-start justify-between text-left'>
      <LeaveSheetTitles scope={isManager ? 'book' : 'bookOwn'} t={t} />
    </SheetHeader>
  )
}

/** The submit button sits in the footer; while it is disabled one line under it says why. */
function LeaveBookFooter({ action, reason }: { action: React.ReactNode; reason: string | null }) {
  return (
    <SheetFooter className='mt-6 flex-col items-stretch gap-1 sm:flex-col sm:items-end sm:space-x-0'>
      {action}
      <DisabledReason id={LEAVE_BLOCK_REASON_ID} reason={reason} />
    </SheetFooter>
  )
}

function getToday(timezone: string): string {
  return formatLocalDateInZone(new Date(), timezone)
}

/** Self-booking starts today at the earliest (tenant timezone); managers may back-date. */
function getMinStartOn(isManager: boolean, timezone: string): string | undefined {
  return isManager ? undefined : getToday(timezone)
}

function getInitialFormState(
  employee: LeaveEmployee,
  initialEmployeeId?: string,
  initialStartOn?: string,
  initialEndOn?: string,
  timezone = DEFAULT_TIMEZONE,
  minStartOn?: string,
): LeaveFormState {
  const requestedStartOn = initialStartOn ?? getToday(timezone)
  const startOn = minStartOn && requestedStartOn < minStartOn ? minStartOn : requestedStartOn
  return {
    employeeId: initialEmployeeId ?? employee.id,
    startOn,
    endOn: initialEndOn && initialEndOn >= startOn ? initialEndOn : startOn,
    note: '',
    leaveType: DEFAULT_LEAVE_TYPE,
    dayPart: 'FULL',
  }
}

function withStartOn(state: LeaveFormState, startOn: string): LeaveFormState {
  const endOn = startOn && state.endOn && state.endOn < startOn ? startOn : state.endOn
  return { ...state, startOn, endOn }
}

function isEndBeforeStart(state: LeaveFormState): boolean {
  return Boolean(state.startOn && state.endOn && state.endOn < state.startOn)
}

function getNotePayload(note: string): Pick<CreateLeavePayload, 'note'> {
  const normalizedNote = note.trim()
  return normalizedNote ? { note: normalizedNote } : {}
}

function getBookingEmployeeName(booking: LeaveRequest, employees: LeaveEmployee[]): string {
  return booking.employee?.name ?? employees.find((employee) => employee.id === booking.employeeId)?.name ?? hrT('leave.bookingSheet.employeeFallback')
}

function getBookingAverageWorkday(booking: LeaveRequest, employee: LeaveEmployee, employees: LeaveEmployee[]): number {
  const owner = [employee, ...employees].find((candidate) => candidate.id === booking.employeeId)
  return owner?.averageWorkdayMinutes ?? 0
}

function LeaveSheetTitles({ scope, t }: { scope: 'view' | 'book' | 'bookOwn' | 'edit'; t: TFunction<'hr'> }) {
  return (
    <div className='space-y-2'>
      <SheetTitle>{t(`leave.bookingSheet.${scope === 'edit' ? 'view' : scope}Title`)}</SheetTitle>
      <SheetDescription>{t(`leave.bookingSheet.${scope}Description`)}</SheetDescription>
    </div>
  )
}

function leaveSubmitLabel(isManager: boolean, requiresApproval: boolean | undefined, t: TFunction<'hr'>): string {
  if (isManager) return t('leave.bookingSheet.submitBook')
  return requiresApproval ? t('leave.bookingSheet.submitOwnRequest') : t('leave.bookingSheet.submitOwn')
}

function leaveBlockReason(endBeforeStart: boolean, rangeBlocked: boolean, t: TFunction<'hr'>): string | null {
  if (endBeforeStart) return t('leave.bookingSheet.endBeforeStart')
  return rangeBlocked ? t('leave.bookingSheet.blocked.range') : null
}

const LEAVE_BLOCK_REASON_ID = 'leave-block-reason'

function LeaveSheetAction({ isPending, invalid, reason, isManager, requiresApproval, t }: { isPending: boolean; invalid: boolean; reason: string | null; isManager: boolean; requiresApproval?: boolean; t: TFunction<'hr'> }) {
  return (
    <Button type='submit' form='leave-booking-form' disabled={isPending || invalid} aria-describedby={disabledReasonDescribedBy(LEAVE_BLOCK_REASON_ID, reason)} className='min-h-11'>
      {isPending ? t('leave.bookingSheet.saving') : leaveSubmitLabel(isManager, requiresApproval, t)}
    </Button>
  )
}

function LeaveBookingActions({ cancel }: { cancel?: HrLeaveSheetCancel }) {
  const access = useAccess()
  const edit = cancel?.edit
  return (
    <div className='flex gap-2'>
      {[edit, cancel].map((item) =>
        item ? (
          <RegistryActionButton
            key={item.action.id}
            action={item.action}
            record={item.record}
            runContext={item.context}
            access={access}
            variant={item === cancel ? 'destructive' : 'outline'}
            showIcon={false}
            className='max-sm:min-h-11'
          />
        ) : null,
      )}
    </div>
  )
}

function LeaveBookingDetails({
  booking,
  employeeName,
  avgMinutesPerWorkday,
  t,
}: {
  booking: LeaveRequest
  employeeName: string
  avgMinutesPerWorkday: number
  t: TFunction<'hr'>
}) {
  return (
    <div className='space-y-5' data-testid='leave-booking-details'>
      <div className='space-y-1'>
        <p className='text-sm font-medium text-foreground'>{employeeName}</p>
        <div className='flex flex-wrap items-center gap-2'>
          <LeaveStatusBadge status={booking.status} />
          <span
            data-testid='leave-booking-type'
            className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', leaveTypeClass(booking.leaveType))}
          >
            {t(leaveTypeLabelKey(booking.leaveType))}
          </span>
        </div>
      </div>
      <dl className='grid gap-4 sm:grid-cols-2'>
        <div>
          <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.start')}</dt>
          <dd className='text-sm'>{formatIsoDateOnly(booking.startOn)}</dd>
        </div>
        <div>
          <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.end')}</dt>
          <dd className='text-sm'>{formatIsoDateOnly(booking.endOn)}</dd>
        </div>
        {/* The API sends no charged minutes for a colleague's booking (AUT-3057). */}
        {deductsLeave(booking.leaveType) && booking.minutesCharged !== null ? (
          <div>
            <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.chargedDays')}</dt>
            <dd className='text-sm'>
              <LeaveMinutesSummary
                minutes={booking.minutesCharged}
                avgMinutesPerWorkday={avgMinutesPerWorkday}
              />
            </dd>
          </div>
        ) : null}
        {booking.dayPart === 'FULL' ? null : (
          <div>
            <dt className='text-sm font-medium text-muted-foreground'>{t('leave.dayPart.label')}</dt>
            <dd className='text-sm' data-testid='leave-booking-day-part'>{t(dayPartLabelKey(booking.dayPart))}</dd>
          </div>
        )}
        {booking.leaveType === 'ABSENT' ? null : (
          <div>
            <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.note')}</dt>
            <dd className='text-sm'>{booking.note || i18n.t('common:placeholders.missing')}</dd>
          </div>
        )}
        {booking.cancelReason ? (
          <div>
            <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.cancelReason')}</dt>
            <dd className='text-sm whitespace-pre-line break-words' data-testid='leave-cancel-reason'>{booking.cancelReason}</dd>
          </div>
        ) : null}
        {booking.rejectReason ? (
          <div>
            <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.rejectReason')}</dt>
            <dd className='text-sm whitespace-pre-line break-words' data-testid='leave-reject-reason'>{booking.rejectReason}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  )
}

function LeaveBookingView({
  booking,
  employeeName,
  avgMinutesPerWorkday,
  cancel,
  timezone,
  onClose,
  t,
}: {
  booking: LeaveRequest
  employeeName: string
  avgMinutesPerWorkday: number
  cancel?: HrLeaveSheetCancel
  timezone: string
  onClose: () => void
  t: TFunction<'hr'>
}) {
  const edit = cancel?.edit
  const editing = Boolean(edit?.editing)
  return (
    <>
      <SheetHeader className='mb-6 flex-row items-start justify-between text-left'>
        <LeaveSheetTitles scope={editing ? 'edit' : 'view'} t={t} />
      </SheetHeader>
      {editing ? (
        <LeaveBookingEditForm key={booking.id} booking={booking} timezone={timezone} t={t} onCancel={() => edit?.onEditingChange(false)} onSaved={onClose} />
      ) : (
        <>
          <div className='mb-6'>
            <LeaveBookingActions cancel={cancel} />
          </div>
          <LeaveBookingDetails booking={booking} employeeName={employeeName} avgMinutesPerWorkday={avgMinutesPerWorkday} t={t} />
        </>
      )}
    </>
  )
}

function LeaveTypeField({
  value,
  onChange,
  t,
}: {
  value: BookableLeaveType
  onChange: (value: BookableLeaveType) => void
  t: TFunction<'hr'>
}) {
  return (
    <div className='space-y-2'>
      <Label htmlFor='leave-type'>{t('leave.bookingSheet.type')}</Label>
      <select
        id='leave-type'
        className='flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:h-10 md:text-sm'
        value={value}
        aria-describedby={deductsLeave(value) ? undefined : 'leave-type-hint'}
        onChange={(event) => onChange(event.target.value as BookableLeaveType)}
      >
        {BOOKABLE_LEAVE_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(leaveTypeLabelKey(type))}
          </option>
        ))}
      </select>
      {deductsLeave(value) ? null : (
        <p id='leave-type-hint' className='text-sm text-muted-foreground'>
          {t('leave.bookingSheet.typeNoDeduction')}
        </p>
      )}
    </div>
  )
}

function useLeaveSubmit({
  formState,
  isManager,
  blocked,
  interruption,
  employeeName,
  onBooked,
  onInterrupted,
  setErrorMessage,
  t,
}: {
  formState: LeaveFormState
  isManager: boolean
  blocked: boolean
  interruption: SickInterruptionState
  employeeName: string
  onBooked: (booking: LeaveRequest) => void
  onInterrupted: () => void
  setErrorMessage: (message: string | null) => void
  t: TFunction<'hr'>
}) {
  const createLeave = useCreateLeave()
  const createEmployeeLeave = useCreateEmployeeLeave()
  const isPending = createLeave.isPending || createEmployeeLeave.isPending || interruption.isPending

  const book = async (): Promise<LeaveRequest> => {
    const range = {
      startOn: formState.startOn,
      endOn: formState.endOn,
      ...dayPartPayload(effectiveDayPart(formState.dayPart, formState.startOn, formState.endOn)),
      ...getNotePayload(formState.note),
    }
    if (isManager) {
      const payload: CreateEmployeeLeavePayload = { employeeId: formState.employeeId, leaveType: formState.leaveType, ...range }
      return createEmployeeLeave.mutateAsync(payload)
    }
    const payload: CreateLeavePayload = range
    return createLeave.mutateAsync(payload)
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)
    if (blocked) return
    try {
      if (interruption.applies) {
        await interruption.book(employeeName)
        onInterrupted()
      } else {
        onBooked(await book())
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, t('leave.bookingSheet.createFailed'), leaveErrorInterpolation(error)))
    }
  }

  return { isPending, handleSubmit }
}

function LeaveBookingForm({
  formState,
  setFormState,
  employees,
  isManager,
  minStartOn,
  endBeforeStart,
  previewState,
  conflicts,
  interruption,
  errorMessage,
  onSubmit: handleSubmit,
  t,
}: {
  formState: LeaveFormState
  setFormState: React.Dispatch<React.SetStateAction<LeaveFormState>>
  employees: LeaveEmployee[]
  isManager: boolean
  minStartOn?: string
  endBeforeStart: boolean
  previewState: ReturnType<typeof useLeaveBookingPreview>
  conflicts: ReturnType<typeof useLeavePlannedOrders>['conflicts']
  interruption: SickInterruptionState
  errorMessage: string | null
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  t: TFunction<'hr'>
}) {
  return (
    <form id='leave-booking-form' onSubmit={handleSubmit} className='space-y-5'>
      {isManager ? (
        <div className='space-y-2'>
          <Label htmlFor='leave-employee'>{t('leave.bookingSheet.employee')}</Label>
          <select
            id='leave-employee'
            className='flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm'
            value={formState.employeeId}
            onChange={(event) => {
              setFormState((current) => ({ ...current, employeeId: event.target.value }))
            }}
          >
            {employees.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {isManager ? (
        <LeaveTypeField
          value={formState.leaveType}
          onChange={(leaveType) => setFormState((current) => ({ ...current, leaveType }))}
          t={t}
        />
      ) : null}

      <LeaveDateRangeFields
        idPrefix='leave'
        startOn={formState.startOn}
        minStartOn={minStartOn}
        endOn={formState.endOn}
        invalid={endBeforeStart}
        onStartChange={(value) => setFormState((current) => withStartOn(current, value))}
        onEndChange={(value) => setFormState((current) => ({ ...current, endOn: value }))}
        t={t}
      />

      {formState.startOn !== '' && formState.startOn === formState.endOn ? (
        <LeaveDayPartField
          value={formState.dayPart}
          onChange={(dayPart) => setFormState((current) => ({ ...current, dayPart }))}
          t={t}
        />
      ) : null}

      <LeaveBookingPreview state={previewState} />
      <SickInterruptionOffer state={interruption} />

      <LeaveYearSplitHint startOn={formState.startOn} endOn={formState.endOn} />
      <MissingHolidaysHint startOn={formState.startOn} endOn={formState.endOn} />
      <LeavePlannedOrdersHint conflicts={conflicts} />

      <div className='space-y-2'>
        <Label htmlFor='leave-note'>{t('leave.bookingSheet.note')}</Label>
        <Textarea
          id='leave-note'
          value={formState.note}
          aria-describedby='leave-note-hint'
          onChange={(event) => {
            setFormState((current) => ({ ...current, note: event.target.value }))
          }}
          className='min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring'
          placeholder={t('leave.bookingSheet.notePlaceholder')}
        />
        <p id='leave-note-hint' className='text-sm text-muted-foreground'>
          {t('leave.bookingSheet.noteVisibilityHint')}
        </p>
      </div>

      {errorMessage ? (
        <Alert variant='destructive'>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

    </form>
  )
}

export function LeaveBookingSheet({
  open,
  onOpenChange,
  employee,
  employees,
  initialEmployeeId,
  initialStartOn,
  initialEndOn,
  timezone = DEFAULT_TIMEZONE,
  booking,
  cancel,
  onShowMonth,
  requiresApproval,
}: LeaveBookingSheetProps) {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const access = useAccess()
  const isManager = can(access, 'hr.leave.create')
  const minStartOn = getMinStartOn(isManager, timezone)
  const [formState, setFormState] = useState(() =>
    getInitialFormState(employee, initialEmployeeId, initialStartOn, initialEndOn, timezone, minStartOn),
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setFormState(getInitialFormState(employee, initialEmployeeId, initialStartOn, initialEndOn, timezone, minStartOn))
    setErrorMessage(null)
  }, [employee, initialEmployeeId, initialStartOn, initialEndOn, open, timezone, minStartOn])

  const endBeforeStart = isEndBeforeStart(formState)
  const planned = useLeavePlannedOrders(formState.employeeId, formState.startOn, formState.endOn, timezone, open && !booking)

  const previewOwner = [employee, ...employees].find((candidate) => candidate.id === formState.employeeId)
  const previewState = useLeaveBookingPreview(formState, {
    isManager,
    active: open && !booking,
    averageWorkdayMinutes: previewOwner?.averageWorkdayMinutes,
  })
  const notifyBooked = useLeaveBookedToast([employee, ...employees], onShowMonth)
  const interruption = useSickInterruption(formState, {
    active: open && !booking && isManager,
    averageWorkdayMinutes: previewOwner?.averageWorkdayMinutes,
  })
  const { isPending, handleSubmit } = useLeaveSubmit({
    formState,
    isManager,
    blocked: endBeforeStart,
    interruption,
    employeeName: previewOwner?.name ?? t('leave.bookingSheet.employeeFallback'),
    onInterrupted: () => {
      onOpenChange(false)
      planned.notify()
    },
    onBooked: (booked) => {
      onOpenChange(false)
      notifyBooked(booked)
      planned.notify()
    },
    setErrorMessage,
    t,
  })

  const blockReason = leaveBlockReason(endBeforeStart, previewState.blocked, t)
  const action = (
    <LeaveSheetAction isPending={isPending} invalid={endBeforeStart || previewState.blocked} reason={blockReason} isManager={isManager} requiresApproval={requiresApproval} t={t} />
  )

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className='w-full overflow-y-auto sm:max-w-xl'
        {...sheetContentProps(booking)}
      >
        {booking ? (
          <LeaveBookingView
            booking={booking}
            employeeName={getBookingEmployeeName(booking, employees)}
            avgMinutesPerWorkday={getBookingAverageWorkday(booking, employee, employees)}
            cancel={cancel}
            timezone={timezone}
            onClose={() => onOpenChange(false)}
            t={t}
          />
        ) : (
          <LeaveBookHeader isManager={isManager} t={t} />
        )}

        {booking ? null : (
          <LeaveBookingForm
            formState={formState}
            setFormState={setFormState}
            employees={employees}
            isManager={isManager}
            minStartOn={minStartOn}
            endBeforeStart={endBeforeStart}
            previewState={previewState}
            conflicts={planned.conflicts}
            interruption={interruption}
            errorMessage={errorMessage}
            onSubmit={handleSubmit}
            t={t}
          />
        )}
        {booking ? null : <LeaveBookFooter action={action} reason={blockReason} />}
      </SheetContent>
    </Sheet>
  )
}
