import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Pencil } from 'lucide-react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'

const REASON_ID = 'order-times-save-reason'

type TimesInput = { timesOk: boolean; start: string; end: string; endDate: string; times: WorkshopOrderScheduleView['times'] }

/** Why the times cannot be saved yet (first fixable reason), or null. */
function timesReasonKey({ timesOk, start, end, endDate, times }: TimesInput) {
  if (!timesOk) return 'orderHeader.times.reasonFormat'
  if (endDate === times.startDate && end <= start) return 'orderHeader.times.invalid'
  if (!times.endOnly) return null
  const later = endDate !== times.currentEndDate ? endDate > times.currentEndDate : end > times.end
  return later ? null : 'orderHeader.times.reasonLater'
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** Start and end times of the order; a running order keeps its start and only gets a later end. */
export function OrderTimesEditor({ times }: { times: WorkshopOrderScheduleView['times'] }) {
  const { t } = useTranslation('workshop')
  const { open, onOpenChange: setOpen } = useActionDialogParam(`${ENTITY_ACTION_IDS.workOrderReschedule}.editTimes`)
  const [start, setStart] = React.useState(times.start)
  const [end, setEnd] = React.useState(times.end)
  const [endDate, setEndDate] = React.useState(times.endDate ?? '')

  React.useEffect(() => {
    if (open) {
      setStart(times.start)
      setEnd(times.end)
      setEndDate(times.endDate ?? '')
    }
  }, [open, times.start, times.end, times.endDate])

  if (!times.canEdit) return null

  const timesOk = TIME_PATTERN.test(start) && TIME_PATTERN.test(end)
  const reasonKey = timesReasonKey({ timesOk, start, end, endDate, times })
  const reason = reasonKey ? t(reasonKey) : null
  const valid = !reasonKey

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (valid && (await times.save(start, end, endDate))) setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-1 min-h-11"
          data-testid="order-times-trigger"
        >
          <Pencil className="mr-1 size-3.5" />
          {t('orderHeader.times.edit')}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" data-testid="order-times-editor">
        <form className="space-y-3" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="order-times-start" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.start')}</Label>
            <Input id="order-times-start" aria-required inputMode="numeric" placeholder="HH:mm" maxLength={5} value={start} onChange={(event) => setStart(event.target.value)} disabled={times.endOnly} className="min-h-11" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="order-times-end" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.end')}</Label>
            <Input id="order-times-end" aria-required inputMode="numeric" placeholder="HH:mm" maxLength={5} value={end} onChange={(event) => setEnd(event.target.value)} className="min-h-11" />
          </div>
        </div>
        {times.endOnly && (
          <div className="space-y-1">
            <Label htmlFor="order-times-end-date" className={REQUIRED_LABEL_CLASS}>{t('orderHeader.times.endDate')}</Label>
            <Select value={endDate} onValueChange={setEndDate}>
              <SelectTrigger id="order-times-end-date" aria-required className="min-h-11" data-testid="order-times-end-date">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {times.endDateOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="min-h-11">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {times.endOnly && <p className="text-xs text-muted-foreground">{t('orderHeader.times.endOnly')}</p>}
        <Button type="submit" className="min-h-11 w-full" disabled={!valid || times.pending} data-testid="order-times-save" aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}>
          {t('actions.save')}
        </Button>
        <DisabledReason id={REASON_ID} reason={reason} />
        </form>
      </PopoverContent>
    </Popover>
  )
}
