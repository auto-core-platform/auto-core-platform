import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Pencil } from 'lucide-react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** Start and end times of the order; a running order keeps its start and only gets a later end. */
export function OrderTimesEditor({ times }: { times: WorkshopOrderScheduleView['times'] }) {
  const { t } = useTranslation('workshop')
  const { open, onOpenChange: setOpen } = useActionDialogParam(`${ENTITY_ACTION_IDS.workOrderReschedule}.editTimes`)
  const [start, setStart] = React.useState(times.start)
  const [end, setEnd] = React.useState(times.end)

  React.useEffect(() => {
    if (open) {
      setStart(times.start)
      setEnd(times.end)
    }
  }, [open, times.start, times.end])

  if (!times.canEdit) return null

  const timesOk = TIME_PATTERN.test(start) && TIME_PATTERN.test(end)
  const valid = timesOk && end > start && (!times.endOnly || end > times.end)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (valid && (await times.save(start, end))) setOpen(false)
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
            <Label htmlFor="order-times-start">{t('planner.createSheet.start')}</Label>
            <Input id="order-times-start" inputMode="numeric" placeholder="HH:mm" maxLength={5} value={start} onChange={(event) => setStart(event.target.value)} disabled={times.endOnly} className="min-h-11" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="order-times-end">{t('planner.createSheet.end')}</Label>
            <Input id="order-times-end" inputMode="numeric" placeholder="HH:mm" maxLength={5} value={end} onChange={(event) => setEnd(event.target.value)} className="min-h-11" />
          </div>
        </div>
        {times.endOnly && <p className="text-xs text-muted-foreground">{t('orderHeader.times.endOnly')}</p>}
        {timesOk && end <= start && (
          <p className="text-xs text-destructive" role="alert">{t('orderHeader.times.invalid')}</p>
        )}
        <Button type="submit" className="min-h-11 w-full" disabled={!valid || times.pending} data-testid="order-times-save">
          {t('actions.save')}
        </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
