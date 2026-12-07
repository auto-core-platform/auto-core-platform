import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getErrorMessage, parseHttpError } from '@/lib/error-utils'
import { formatDateTime, formatIsoDateTimeInZone } from '@/lib/format'

type CalendarImpactRequest = components['schemas']['CalendarImpactRequestDto']
type CalendarImpactResponse = components['schemas']['CalendarImpactResponseDto']
type CalendarImpactConflict = components['schemas']['CalendarImpactConflictDto']

/** Read-only check: which booked appointments a holiday or hours change would hit. */
async function previewWorkshopCalendarImpact(
  payload: CalendarImpactRequest,
): Promise<CalendarImpactResponse> {
  const response = await fetchWithAuth('/api/workshop/holidays/impact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    throw await parseHttpError(response, 'Failed to check calendar impact')
  }
  return response.json() as Promise<CalendarImpactResponse>
}

type PendingSave = {
  conflicts: CalendarImpactConflict[]
  total: number
  save: () => Promise<void>
}

type CalendarImpactGuard = {
  /** Checks the change first; saves right away when no appointment is affected. */
  run: (request: CalendarImpactRequest, save: () => Promise<void>) => Promise<void>
  isChecking: boolean
  dialog: React.ReactNode
}

function CalendarImpactDialog({
  pending,
  timezone,
  isSaving,
  onCancel,
  onConfirm,
}: {
  pending: PendingSave | null
  timezone: string
  isSaving: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('settings')
  const first = pending?.conflicts[0]
  const plannerDate = first ? formatIsoDateTimeInZone(first.scheduledStartAt, timezone)?.slice(0, 10) : null
  const hidden = pending ? pending.total - pending.conflicts.length : 0

  return (
    <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent data-testid='calendar-impact-dialog' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('workshopHours.impact.title', { count: pending?.total ?? 0 })}</DialogTitle>
        </DialogHeader>
        <ul className='max-h-72 space-y-2 overflow-y-auto' data-testid='calendar-impact-list'>
          {pending?.conflicts.map((conflict) => (
            <li key={conflict.orderId} className='rounded-md border border-border p-2 text-sm'>
              <p className='font-medium'>
                {conflict.orderNumber}
                {conflict.customerName ? ` · ${conflict.customerName}` : ''}
              </p>
              <p className='text-muted-foreground'>
                {formatDateTime(conflict.scheduledStartAt, { timeZone: timezone })}
                {' · '}
                {t(`workshopHours.impact.reason.${conflict.reason}`)}
              </p>
            </li>
          ))}
        </ul>
        {hidden > 0 ? (
          <p className='text-sm text-muted-foreground'>{t('workshopHours.impact.more', { count: hidden })}</p>
        ) : null}
        <DialogFooter className='gap-2 max-sm:flex-col'>
          <Button type='button' variant='outline' className='max-sm:min-h-11' onClick={onCancel}>
            {t('workshopHours.impact.cancel')}
          </Button>
          {plannerDate ? (
            <Link
              to={`/workshop/planner?date=${plannerDate}`}
              className={buttonVariants({ variant: 'outline' }) + ' max-sm:min-h-11'}
            >
              {t('workshopHours.impact.openPlanner')}
            </Link>
          ) : null}
          <Button type='button' className='max-sm:min-h-11' disabled={isSaving} onClick={onConfirm}>
            {t('workshopHours.impact.saveAnyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function useCalendarImpactGuard(settings?: { timezone: string }): CalendarImpactGuard {
  const timezone = settings?.timezone ?? 'Europe/Vienna'
  const { t } = useTranslation('settings')
  const [isChecking, setIsChecking] = React.useState(false)
  const [pending, setPending] = React.useState<PendingSave | null>(null)
  const [isSaving, setIsSaving] = React.useState(false)

  const run = React.useCallback(
    async (request: CalendarImpactRequest, save: () => Promise<void>) => {
      if (isChecking) return
      let impact
      setIsChecking(true)
      try {
        impact = await previewWorkshopCalendarImpact(request)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('workshopHours.impact.checkFailed')))
        return
      } finally {
        setIsChecking(false)
      }
      if (impact.total === 0) {
        await save()
        return
      }
      setPending({ conflicts: impact.conflicts, total: impact.total, save })
    },
    [isChecking, t],
  )

  const confirm = React.useCallback(async () => {
    if (!pending) return
    setIsSaving(true)
    try {
      await pending.save()
    } finally {
      setIsSaving(false)
      setPending(null)
    }
  }, [pending])

  return {
    run,
    isChecking,
    dialog: (
      <CalendarImpactDialog
        pending={pending}
        timezone={timezone}
        isSaving={isSaving}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
      />
    ),
  }
}
