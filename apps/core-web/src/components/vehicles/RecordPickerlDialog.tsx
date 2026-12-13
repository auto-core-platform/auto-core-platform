import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCreateVehicleInspectionRecord, type CreateVehicleInspectionRecordDto } from '@/api/vehicle-inspection-records'
import { getErrorMessage } from '@/lib/error-utils'
import { PickerlOpenOrder } from './PickerlOpenOrder'
import { useRecordPickerlOrderLink } from './useRecordPickerlOrderLink'
import { pickerlSuggestionReason, useNextPickerlSuggestion } from './pickerl-suggestion'

type RecordPickerlDialogProps = {
  vehicleId: string
  /** Shown in the title so the user sees which vehicle the sticker is for. */
  plate?: string
  open: boolean
  initialInspectedOn?: string
  /** Task the record belongs to when the caller already knows it (task completion flow). */
  workshopTaskId?: string
  onOpenChange: (open: boolean) => void
}

export function formatLocalDateInput(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function defaultFormValues(initialInspectedOn?: string) {
  const now = initialInspectedOn
    ? new Date(`${initialInspectedOn}T00:00:00`)
    : new Date()
  return {
    inspectedOn: initialInspectedOn ?? formatLocalDateInput(now),
    dueYear: String(now.getFullYear() + 2),
    dueMonth: String(now.getMonth() + 1),
    stationName: '',
    notes: '',
  }
}

function buildRecordPayload(
  form: { inspectedOn: string; dueYear: string; dueMonth: string; stationName: string; notes: string },
  workshopTaskId: string | undefined,
): CreateVehicleInspectionRecordDto {
  return {
    inspection_type: 'PICKERL_57A',
    inspected_on: form.inspectedOn,
    plaketten_valid_until_year: Number.parseInt(form.dueYear, 10),
    plaketten_valid_until_month: Number.parseInt(form.dueMonth, 10),
    station_name: form.stationName.trim() || undefined,
    notes: form.notes.trim() || undefined,
    workshop_task_id: workshopTaskId,
  }
}

function suggestionForDate<T extends { inspected_on: string }>(suggestion: T | null | undefined, inspectedOn: string) {
  return suggestion?.inspected_on === inspectedOn ? suggestion : null
}

function recordDialogTitle(t: TFunction<['vehicles', 'common']>, plate?: string) {
  return plate
    ? t('vehicles:recordPickerlDialog.titleWithPlate', { plate })
    : t('vehicles:recordPickerlDialog.title')
}

function PickerlDueFields({
  dueYear,
  dueMonth,
  onChange,
}: {
  dueYear: string
  dueMonth: string
  onChange: (field: 'year' | 'month', value: string) => void
}) {
  const { t } = useTranslation(['vehicles'])
  return (
    <div className='grid grid-cols-2 gap-3'>
      <div className='grid gap-2'>
        <Label htmlFor='pickerl-due-year'>{t('vehicles:recordPickerlDialog.dueYear')}</Label>
        <Input
          id='pickerl-due-year'
          type='number'
          min={1980}
          max={2100}
          value={dueYear}
          onChange={(event) => onChange('year', event.target.value)}
        />
      </div>
      <div className='grid gap-2'>
        <Label htmlFor='pickerl-due-month'>{t('vehicles:recordPickerlDialog.dueMonth')}</Label>
        <Input
          id='pickerl-due-month'
          type='number'
          min={1}
          max={12}
          value={dueMonth}
          onChange={(event) => onChange('month', event.target.value)}
        />
      </div>
    </div>
  )
}

export function RecordPickerlDialog({
  vehicleId,
  plate,
  open,
  initialInspectedOn,
  workshopTaskId,
  onOpenChange,
}: RecordPickerlDialogProps) {
  const { t } = useTranslation(['vehicles', 'common'])
  const createRecord = useCreateVehicleInspectionRecord(vehicleId)
  const [inspectedOn, setInspectedOn] = useState(defaultFormValues(initialInspectedOn).inspectedOn)
  const [dueYear, setDueYear] = useState(defaultFormValues(initialInspectedOn).dueYear)
  const [dueMonth, setDueMonth] = useState(defaultFormValues(initialInspectedOn).dueMonth)
  const [stationName, setStationName] = useState('')
  const [notes, setNotes] = useState('')
  const [dueEdited, setDueEdited] = useState(false)
  const orderLink = useRecordPickerlOrderLink(vehicleId, open, workshopTaskId)
  const suggestion = useNextPickerlSuggestion(vehicleId, open)
  const applied = suggestionForDate(suggestion, inspectedOn)

  useEffect(() => {
    if (!open) {
      return
    }
    const defaults = defaultFormValues(initialInspectedOn)
    setInspectedOn(defaults.inspectedOn)
    setDueYear(defaults.dueYear)
    setDueMonth(defaults.dueMonth)
    setStationName('')
    setNotes('')
    setDueEdited(false)
  }, [open, initialInspectedOn])

  useEffect(() => {
    if (!open || dueEdited || !applied) {
      return
    }
    setDueYear(String(applied.year))
    setDueMonth(String(applied.month))
  }, [open, dueEdited, applied])

  async function handleSubmit() {
    try {
      await createRecord.mutateAsync(
        buildRecordPayload({ inspectedOn, dueYear, dueMonth, stationName, notes }, orderLink.linkedTaskId),
      )
      toast.success(t('vehicles:recordPickerlDialog.saved'))
      await orderLink.completeTaskIfChosen()
      onOpenChange(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('vehicles:recordPickerlDialog.saveFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{recordDialogTitle(t, plate)}</DialogTitle>
        </DialogHeader>
        <div className='grid gap-4 py-2'>
          <PickerlOpenOrder link={orderLink} />
          <div className='grid gap-2'>
            <Label htmlFor='pickerl-inspected-on'>{t('vehicles:recordPickerlDialog.inspectedOn')}</Label>
            <DateField id='pickerl-inspected-on' value={inspectedOn} onChange={setInspectedOn} />
          </div>
          <PickerlDueFields
            dueYear={dueYear}
            dueMonth={dueMonth}
            onChange={(field, value) => {
              setDueEdited(true)
              if (field === 'year') setDueYear(value)
              else setDueMonth(value)
            }}
          />
          {applied && (
            <p className='text-sm text-muted-foreground' data-testid='pickerl-suggestion-reason'>
              {pickerlSuggestionReason(t, applied)}
            </p>
          )}
          <div className='grid gap-2'>
            <Label htmlFor='pickerl-station'>{t('vehicles:recordPickerlDialog.stationOptional')}</Label>
            <Input
              id='pickerl-station'
              value={stationName}
              onChange={(event) => setStationName(event.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='pickerl-notes'>{t('vehicles:recordPickerlDialog.notesOptional')}</Label>
            <Input
              id='pickerl-notes'
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('common:actions.cancel')}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={createRecord.isPending}>
            {t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
