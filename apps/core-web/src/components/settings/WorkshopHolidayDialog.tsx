import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { toastLeaveRecalc } from '@/components/settings/holiday-leave-recalc-toast'

import {
  type CreateWorkshopHolidayPayload,
  type WorkshopHoliday,
  useCreateWorkshopHoliday,
  useUpdateWorkshopHoliday,
} from '@/api/workshop'
import { useCalendarImpactGuard } from '@/components/settings/calendar-impact-guard'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DateField } from '@/components/ui/date-field'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { Input } from '@/components/ui/input'
import { TimeField } from '@/components/ui/time-field'
import { Label } from '@/components/ui/label'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  HolidayDateFeedback,
  holidayDateInvalidProps,
  useHolidayDateFeedback,
} from '@/components/settings/holiday-date-feedback'
import {
  type HolidayFieldErrors,
  holidayRequiredErrors,
  isHolidayDateTaken,
  needsPastDateConfirmation,
} from '@/components/settings/workshop-holiday-form'
import { getErrorMessage } from '@/lib/error-utils'

type WorkshopHolidayDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  holiday?: WorkshopHoliday | null
  timezone: string
}

type FormState = {
  name: string
  observedOn: string
  repeatsAnnually: boolean
  isClosed: boolean
  openTime: string
  closeTime: string
}

function normalizeTimeValue(value: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(value)
  return match ? `${match[1]}:${match[2]}` : value
}

const defaultFormState: FormState = {
  name: '',
  observedOn: '',
  repeatsAnnually: false,
  isClosed: true,
  openTime: '08:00',
  closeTime: '12:00',
}

function toFormState(holiday?: WorkshopHoliday | null): FormState {
  if (!holiday) return defaultFormState

  return {
    name: holiday.name,
    observedOn: holiday.observedOn,
    repeatsAnnually: holiday.repeatsAnnually,
    isClosed: holiday.isClosed,
    openTime: normalizeTimeValue(holiday.openTime ?? '08:00'),
    closeTime: normalizeTimeValue(holiday.closeTime ?? '12:00'),
  }
}

export function WorkshopHolidayDialog({
  open,
  onOpenChange,
  holiday,
  timezone,
}: WorkshopHolidayDialogProps) {
  const { t } = useTranslation(['settings', 'common'])
  const createMutation = useCreateWorkshopHoliday()
  const updateMutation = useUpdateWorkshopHoliday()
  const [formState, setFormState] = React.useState<FormState>(defaultFormState)
  const [fieldErrors, setFieldErrors] = React.useState<HolidayFieldErrors>({})
  const { dateError, pastWarning, reset: resetDateFeedback, showDateTaken, askPastConfirmation } =
    useHolidayDateFeedback()

  React.useEffect(() => {
    if (!open) return
    setFormState(toFormState(holiday))
    setFieldErrors({})
    resetDateFeedback()
  }, [holiday, open, resetDateFeedback])

  const isEditing = Boolean(holiday)
  const impactGuard = useCalendarImpactGuard({ timezone })
  const isPending = createMutation.isPending || updateMutation.isPending || impactGuard.isChecking

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()

    if (isPending) return

    const name = formState.name.trim()
    const missing = holidayRequiredErrors(formState, {
      name: t('workshopHours.holidayDialog.toast.nameRequired'),
      observedOn: t('workshopHours.holidayDialog.toast.dateRequired'),
    })
    setFieldErrors(missing)
    if (Object.keys(missing).length > 0) return

    if (!formState.isClosed && formState.closeTime <= formState.openTime) {
      toast.error(t('workshopHours.holidayDialog.toast.closeTimeInvalid'))
      return
    }

    if (!pastWarning && needsPastDateConfirmation(formState.observedOn, formState.repeatsAnnually, timezone)) {
      askPastConfirmation()
      return
    }

    const payload: CreateWorkshopHolidayPayload = {
      name,
      observedOn: formState.observedOn,
      repeatsAnnually: formState.repeatsAnnually,
      isClosed: formState.isClosed,
      ...(formState.isClosed
        ? {}
        : {
            openTime: normalizeTimeValue(formState.openTime),
            closeTime: normalizeTimeValue(formState.closeTime),
          }),
    }

    const save = async () => {
      try {
        if (isEditing && holiday) {
          const updated = await updateMutation.mutateAsync({ id: holiday.id, payload })
          toast.success(t('workshopHours.holidayDialog.toast.updated'))
          toastLeaveRecalc(t, updated.leaveRecalc)
        } else {
          const created = await createMutation.mutateAsync(payload)
          toast.success(t('workshopHours.holidayDialog.toast.created'))
          toastLeaveRecalc(t, created.leaveRecalc)
        }
        onOpenChange(false)
      } catch (error: unknown) {
        const message = getErrorMessage(error, t('workshopHours.holidayDialog.toast.saveFailed'))
        if (isHolidayDateTaken(error)) {
          showDateTaken(message)
          return
        }
        toast.error(message)
      }
    }

    await impactGuard.run(
      {
        holiday: {
          holidayId: holiday?.id,
          observedOn: payload.observedOn,
          repeatsAnnually: payload.repeatsAnnually,
          isClosed: payload.isClosed,
          openTime: payload.openTime,
          closeTime: payload.closeTime,
        },
      },
      save,
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{isEditing ? t('workshopHours.holidayDialog.editTitle') : t('workshopHours.holidayDialog.createTitle')}</DialogTitle>
        </DialogHeader>

        <form onSubmit={guardDateTextSubmit(handleSubmit)} noValidate className='space-y-4'>
          <div className='space-y-2'>
            <Label htmlFor='holiday-name' className={REQUIRED_LABEL_CLASS}>{t('workshopHours.holidayDialog.name')}</Label>
            <Input
              id='holiday-name'
              value={formState.name}
              onChange={(event) => {
                setFormState((previous) => ({ ...previous, name: event.target.value }))
                setFieldErrors((previous) => ({ ...previous, name: undefined }))
              }}
              placeholder={t('workshopHours.holidayDialog.namePlaceholder')}
              aria-required
              {...fieldInvalidProps('holiday-name-error', fieldErrors.name)}
            />
            <FieldError id='holiday-name-error' message={fieldErrors.name} />
          </div>

          <div className='space-y-2'>
            <Label htmlFor='holiday-date' className={REQUIRED_LABEL_CLASS}>{t('workshopHours.holidayDialog.date')}</Label>
            <DateField
              id='holiday-date'
              value={formState.observedOn}
              onChange={(observedOn) => {
                setFormState((previous) => ({ ...previous, observedOn }))
                setFieldErrors((previous) => ({ ...previous, observedOn: undefined }))
                resetDateFeedback()
              }}
              {...(fieldErrors.observedOn
                ? fieldInvalidProps('holiday-date-required', fieldErrors.observedOn)
                : holidayDateInvalidProps(dateError))}
            />
            <FieldError id='holiday-date-required' message={fieldErrors.observedOn} />
            <HolidayDateFeedback dateError={dateError} pastWarning={pastWarning} />
          </div>

          <div className='flex items-center gap-2'>
            <Checkbox
              id='holiday-annual'
              checked={formState.repeatsAnnually}
              onCheckedChange={(checked) => {
                setFormState((previous) => ({
                  ...previous,
                  repeatsAnnually: checked === true,
                }))
                resetDateFeedback()
              }}
            />
            <Label htmlFor='holiday-annual'>{t('workshopHours.holidayDialog.repeatsAnnually')}</Label>
          </div>

          <div className='flex items-center gap-2'>
            <Checkbox
              id='holiday-closed'
              checked={formState.isClosed}
              onCheckedChange={(checked) => {
                setFormState((previous) => ({
                  ...previous,
                  isClosed: checked === true,
                }))
              }}
            />
            <Label htmlFor='holiday-closed'>{t('workshopHours.holidayDialog.closedAllDay')}</Label>
          </div>

          {!formState.isClosed ? (
            <div className='grid grid-cols-2 gap-4'>
              <div className='space-y-2'>
                <Label htmlFor='holiday-open' className={REQUIRED_LABEL_CLASS}>{t('workshopHours.holidayDialog.open')}</Label>
                <TimeField
                  id='holiday-open'
                  value={formState.openTime}
                  onChange={(time) => {
                    setFormState((previous) => ({ ...previous, openTime: time }))
                  }}
                  required
                />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='holiday-close' className={REQUIRED_LABEL_CLASS}>{t('workshopHours.holidayDialog.close')}</Label>
                <TimeField
                  id='holiday-close'
                  value={formState.closeTime}
                  onChange={(time) => {
                    setFormState((previous) => ({ ...previous, closeTime: time }))
                  }}
                  required
                />
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button type='button' variant='outline' onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type='submit' disabled={isPending}>
              {isPending
                ? t('workshopHours.holidayDialog.saving')
                : pastWarning
                  ? t('workshopHours.holidayDialog.saveAnyway')
                  : isEditing
                    ? t('workshopHours.holidayDialog.save')
                    : t('workshopHours.holidayDialog.create')}
            </Button>
          </DialogFooter>
        </form>
        {impactGuard.dialog}
      </DialogContent>
    </Dialog>
  )
}
