import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TimeField, isValidTime } from '@/components/ui/time-field'
import { Pencil } from 'lucide-react'
import type { WorkshopOrderScheduleView } from '../hooks/useWorkshopOrderSchedule'

/** Start and end times of the order; a running order keeps its start and only gets a later end. */
export function OrderTimesEditor({ times }: { times: WorkshopOrderScheduleView['times'] }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = React.useState(false)
  const [start, setStart] = React.useState(times.start)
  const [end, setEnd] = React.useState(times.end)

  React.useEffect(() => {
    if (open) {
      setStart(times.start)
      setEnd(times.end)
    }
  }, [open, times.start, times.end])

  if (!times.canEdit) return null

  const valid = isValidTime(start) && isValidTime(end) && end > start && (!times.endOnly || end > times.end)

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
            <Label htmlFor="order-times-start">{t('orderHeader.times.start')}</Label>
            <TimeField id="order-times-start" value={start} onChange={setStart} disabled={times.endOnly} className="min-h-11" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="order-times-end">{t('orderHeader.times.end')}</Label>
            <TimeField id="order-times-end" value={end} onChange={setEnd} className="min-h-11" />
          </div>
        </div>
        {times.endOnly && <p className="text-xs text-muted-foreground">{t('orderHeader.times.endOnly')}</p>}
        {!valid && start !== '' && end !== '' && (
          <p className="text-xs text-destructive" role="alert">{t('orderHeader.times.invalid')}</p>
        )}
        <Button type="submit" className="min-h-11 w-full" disabled={!valid || times.pending} data-testid="order-times-save">
          {t('orderHeader.times.save')}
        </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
