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
import { StatusBadge } from '@/components/status/StatusBadge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { LeaveMissingHolidaysHint } from '@/components/hr/LeaveMissingHolidaysHint'
import { formatIsoDateOnly, formatLocalDateInZone } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { leaveErrorInterpolation } from './leave-booking-error'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

function hrT(key: string): string {
  const t = i18n.getFixedT(i18n.language, 'hr') as (k: string) => string
  return t(key)
}

type LeaveEmployee = Pick<Employee, 'id' | 'name' | 'role'>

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
}

type LeaveFormState = {
  employeeId: string
  startOn: string
  endOn: string
  note: string
}

function getToday(timezone: string): string {
  return formatLocalDateInZone(new Date(), timezone)
}

function getInitialFormState(
  employee: LeaveEmployee,
  initialEmployeeId?: string,
  initialStartOn?: string,
  initialEndOn?: string,
  timezone = DEFAULT_TIMEZONE,
): LeaveFormState {
  const startOn = initialStartOn ?? getToday(timezone)
  return {
    employeeId: initialEmployeeId ?? employee.id,
    startOn,
    endOn: initialEndOn ?? startOn,
    note: '',
  }
}

function getNotePayload(note: string): Pick<CreateLeavePayload, 'note'> {
  const normalizedNote = note.trim()
  return normalizedNote ? { note: normalizedNote } : {}
}

function getBookingEmployeeName(booking: LeaveRequest, employees: LeaveEmployee[]): string {
  return booking.employee?.name ?? employees.find((employee) => employee.id === booking.employeeId)?.name ?? hrT('leave.bookingSheet.employeeFallback')
}

function LeaveSheetTitles({ isView, t }: { isView: boolean; t: TFunction<'hr'> }) {
  const scope = isView ? 'view' : 'book'
  return (
    <div className='space-y-2'>
      <SheetTitle>{t(`leave.bookingSheet.${scope}Title`)}</SheetTitle>
      <SheetDescription>{t(`leave.bookingSheet.${scope}Description`)}</SheetDescription>
    </div>
  )
}

function LeaveSheetAction({ isPending, t }: { isPending: boolean; t: TFunction<'hr'> }) {
  return (
    <Button type='submit' form='leave-booking-form' disabled={isPending}>
      {isPending ? t('leave.bookingSheet.saving') : t('leave.bookLeave')}
    </Button>
  )
}

function LeaveBookingActions({
  booking,
  cancel,
  onEdit,
  t,
}: {
  booking: LeaveRequest
  cancel?: HrLeaveSheetCancel
  onEdit: () => void
  t: TFunction<'hr'>
}) {
  const access = useAccess()
  const canEdit = booking.status === 'BOOKED' && can(access, 'hr.leave.update')
  return (
    <div className='flex gap-2'>
      {canEdit ? (
        <Button type='button' variant='outline' onClick={onEdit} className='max-sm:min-h-11'>
          {t('leave.bookingSheet.edit')}
        </Button>
      ) : null}
      {cancel ? (
        <RegistryActionButton
          action={cancel.action}
          record={cancel.record}
          runContext={cancel.context}
          access={access}
          variant='destructive'
          showIcon={false}
          className='max-sm:min-h-11'
        />
      ) : null}
    </div>
  )
}

function LeaveBookingDetails({ booking, employeeName, t }: { booking: LeaveRequest; employeeName: string; t: TFunction<'hr'> }) {
  return (
    <div className='space-y-5' data-testid='leave-booking-details'>
      <div className='space-y-1'>
        <p className='text-sm font-medium text-foreground'>{employeeName}</p>
        <StatusBadge status={booking.status} />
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
        <div>
          <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.chargedMin')}</dt>
          <dd className='text-sm'>{booking.minutesCharged}</dd>
        </div>
        <div>
          <dt className='text-sm font-medium text-muted-foreground'>{t('leave.bookingSheet.note')}</dt>
          <dd className='text-sm'>{booking.note || i18n.t('common:placeholders.missing')}</dd>
        </div>
      </dl>
    </div>
  )
}

function LeaveBookingView({
  booking,
  employeeName,
  cancel,
  onClose,
  t,
}: {
  booking: LeaveRequest
  employeeName: string
  cancel?: HrLeaveSheetCancel
  onClose: () => void
  t: TFunction<'hr'>
}) {
  const [editing, setEditing] = useState(false)
  return (
    <>
      <SheetHeader className='mb-6 flex-row items-start justify-between text-left'>
        <LeaveSheetTitles isView t={t} />
      </SheetHeader>
      {editing ? null : (
        <div className='mb-6'>
          <LeaveBookingActions booking={booking} cancel={cancel} onEdit={() => setEditing(true)} t={t} />
        </div>
      )}
      {editing ? (
        <LeaveBookingEditForm key={booking.id} booking={booking} t={t} onCancel={() => setEditing(false)} onSaved={onClose} />
      ) : (
        <LeaveBookingDetails booking={booking} employeeName={employeeName} t={t} />
      )}
    </>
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
}: LeaveBookingSheetProps) {
  const { t } = useTranslation('hr')
  useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const access = useAccess()
  const isManager = can(access, 'hr.leave.create')
  const createLeave = useCreateLeave()
  const createEmployeeLeave = useCreateEmployeeLeave()
  const [formState, setFormState] = useState(() =>
    getInitialFormState(employee, initialEmployeeId, initialStartOn, initialEndOn, timezone),
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setFormState(getInitialFormState(employee, initialEmployeeId, initialStartOn, initialEndOn, timezone))
    setErrorMessage(null)
  }, [employee, initialEmployeeId, initialStartOn, initialEndOn, open, timezone])

  const isPending = createLeave.isPending || createEmployeeLeave.isPending

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage(null)

    try {
      if (isManager) {
        const payload: CreateEmployeeLeavePayload = {
          employeeId: formState.employeeId,
          startOn: formState.startOn,
          endOn: formState.endOn,
          ...getNotePayload(formState.note),
        }
        await createEmployeeLeave.mutateAsync(payload)
      } else {
        const payload: CreateLeavePayload = {
          startOn: formState.startOn,
          endOn: formState.endOn,
          ...getNotePayload(formState.note),
        }
        await createLeave.mutateAsync(payload)
      }
      onOpenChange(false)
    } catch (error) {
      const message = getErrorMessage(error, t('leave.bookingSheet.createFailed'), leaveErrorInterpolation(error))
      setErrorMessage(message)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className='w-full overflow-y-auto sm:max-w-xl'
        {...(booking ? { 'data-table-row': 'true', 'data-row-id': booking.id } : {})}
      >
        {booking ? (
          <LeaveBookingView
            booking={booking}
            employeeName={getBookingEmployeeName(booking, employees)}
            cancel={cancel}
            onClose={() => onOpenChange(false)}
            t={t}
          />
        ) : (
          <>
          <SheetHeader className='mb-6 flex-row items-start justify-between text-left'>
            <LeaveSheetTitles isView={false} t={t} />
            <LeaveSheetAction isPending={isPending} t={t} />
          </SheetHeader>
          <form id='leave-booking-form' onSubmit={handleSubmit} className='space-y-5'>
            <div className='space-y-2'>
              <Label htmlFor='leave-employee'>{t('leave.bookingSheet.employee')}</Label>
              {isManager ? (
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
              ) : (
                <Input id='leave-employee' value={employee.name} readOnly />
              )}
            </div>

            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-2'>
                <Label htmlFor='leave-start'>{t('leave.bookingSheet.start')}</Label>
                <Input
                  id='leave-start'
                  type='date'
                  value={formState.startOn}
                  onChange={(event) => {
                    setFormState((current) => ({ ...current, startOn: event.target.value }))
                  }}
                  required
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='leave-end'>{t('leave.bookingSheet.end')}</Label>
                <Input
                  id='leave-end'
                  type='date'
                  value={formState.endOn}
                  onChange={(event) => {
                    setFormState((current) => ({ ...current, endOn: event.target.value }))
                  }}
                  required
                />
              </div>
            </div>

            <LeaveMissingHolidaysHint startOn={formState.startOn} endOn={formState.endOn} />

            <div className='space-y-2'>
              <Label htmlFor='leave-note'>{t('leave.bookingSheet.note')}</Label>
              <textarea
                id='leave-note'
                value={formState.note}
                onChange={(event) => {
                  setFormState((current) => ({ ...current, note: event.target.value }))
                }}
                className='min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring'
                placeholder={t('leave.bookingSheet.notePlaceholder')}
              />
            </div>

            {errorMessage ? (
              <Alert variant='destructive'>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

          </form>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
