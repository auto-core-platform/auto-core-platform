import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCorrectWorkshopTaskLaborEntry,
  useWorkshopTaskLaborEntries,
  type WorkshopLaborEntry,
} from '@/api/workshop-labor-entries'
import { useWorkshopSettings } from '@/api/workshop'
import { useAccess } from '@/access/use-access'
import { canCorrectWorkshopLaborEntries } from '@/features/actions/action-role-predicates'
import { hoursBetween } from '@/features/workshop/clocked-time'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createTaskLaborCorrectAction,
  createTaskLaborCorrectButtonAction,
  type TaskLaborCorrectRunContext,
} from '@/features/actions/task-labor-correct-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber, formatTimeInZone } from '@/lib/format'
import { TASK_FACT_LABEL } from './task-detail-look'
import { isOccurredAtInFuture, toLocalParts, toOccurredAt } from '@/components/hr/attendance-entry-form'

const NO_ENTRIES: WorkshopLaborEntry[] = []
const FALLBACK_TIMEZONE = 'Europe/Vienna'
const REASON_ID = 'labor-entry-block-reason'

function hoursOf(entry: WorkshopLaborEntry): number | null {
  if (!entry.endedAt) return null
  return hoursBetween(new Date(entry.startedAt).getTime(), new Date(entry.endedAt).getTime())
}

type CorrectDraft = { date: string; time: string; reason: string }

/** Why the correction cannot be saved yet (first missing thing), or null. */
export function laborCorrectionBlock(draft: CorrectDraft, timezone: string): 'time' | 'reason' | 'future' | null {
  if (!draft.date || !draft.time) return 'time'
  if (!draft.reason.trim()) return 'reason'
  return isOccurredAtInFuture(timezone, draft.date, draft.time) ? 'future' : null
}

function CorrectDialog({ orderId, taskId, entry, timezone, onClose }: { orderId: string; taskId: string; entry: WorkshopLaborEntry; timezone: string; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const correct = useCorrectWorkshopTaskLaborEntry()
  const [draft, setDraft] = useState<CorrectDraft>(() => ({ ...toLocalParts(entry.endedAt ?? entry.startedAt, timezone), reason: '' }))
  const [error, setError] = useState<string | null>(null)
  const block = laborCorrectionBlock(draft, timezone)
  const blockText = block ? t(`taskList.labor.${block === 'time' ? 'timeMissing' : block === 'reason' ? 'reasonMissing' : 'future'}`) : null

  const submit = () => {
    const endedAt = toOccurredAt(timezone, draft.date, draft.time)
    if (block || !endedAt) return
    setError(null)
    correct.mutate(
      { orderId, taskId, entryId: entry.id, payload: { endedAt, reason: draft.reason.trim() } },
      {
        onSuccess: () => {
          toast.success(t('taskList.labor.success'))
          onClose()
        },
        onError: (failure) => setError(getErrorMessage(failure, t('taskList.labor.failed'))),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md' data-testid='labor-entry-dialog' aria-describedby={undefined}>
        <form onSubmit={guardDateSubmit((event) => { event.preventDefault(); submit() })} className='space-y-4' noValidate>
          <DialogHeader>
            <DialogTitle>{t('taskList.labor.dialogTitle')}</DialogTitle>
            <p className='text-sm text-muted-foreground'>
              {entry.employeeName} · {formatTimeInZone(entry.startedAt, timezone) ?? '—'} – {formatTimeInZone(entry.endedAt ?? entry.startedAt, timezone) ?? '—'}
            </p>
          </DialogHeader>
          <div className='grid gap-3 sm:grid-cols-3'>
            <div className='space-y-1 sm:col-span-2'>
              <label htmlFor='labor-end-date' className='text-sm font-medium'>{t('taskList.labor.endDate')}</label>
              <DateField id='labor-end-date' className='min-h-11' value={draft.date} onChange={(date) => setDraft((d) => ({ ...d, date }))} />
            </div>
            <div className='space-y-1'>
              <label htmlFor='labor-end-time' className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('taskList.labor.end')}</label>
              <Input id='labor-end-time' type='time' className='min-h-11' aria-required='true' value={draft.time} onChange={(event) => setDraft((d) => ({ ...d, time: event.target.value }))} />
            </div>
          </div>
          <div className='space-y-1'>
            <label htmlFor='labor-reason' className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('taskList.labor.reason')}</label>
            <Input id='labor-reason' className='min-h-11' aria-required='true' value={draft.reason} onChange={(event) => setDraft((d) => ({ ...d, reason: event.target.value }))} />
          </div>
          <p className='text-sm text-muted-foreground'>{t('taskList.labor.logged')}</p>
          {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
          <DialogFooter className='gap-2 max-sm:flex-col-reverse'>
            <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>{t('taskList.labor.cancel')}</Button>
            <div className='flex flex-col gap-1 sm:items-end'>
              <Button type='submit' className='min-h-11' disabled={correct.isPending || block !== null} aria-describedby={disabledReasonDescribedBy(REASON_ID, blockText)}>
                {t('taskList.labor.submit')}
              </Button>
              <DisabledReason id={REASON_ID} reason={blockText} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EntryRow({ orderId, entry, timezone, context }: { orderId: string; entry: WorkshopLaborEntry; timezone: string; context: TaskLaborCorrectRunContext }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const action = useMemo(() => createTaskLaborCorrectButtonAction(entry, t('taskList.labor.correct')), [entry, t])
  const hours = hoursOf(entry)
  return (
    <li className='flex flex-wrap items-center gap-x-2' data-testid={`labor-entry-${entry.id}`}>
      <span className='text-sm'>
        {entry.employeeName} · {formatTimeInZone(entry.startedAt, timezone) ?? '—'} – {entry.endedAt ? (formatTimeInZone(entry.endedAt, timezone) ?? '—') : t('taskList.labor.running')}
        {hours === null ? null : ` · ${t('taskList.labor.hours', { hours: formatNumber(hours, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}`}
      </span>
      <span className='flex items-center gap-2'>
        {entry.needsReview ? <Badge variant='outline' title={t('taskList.labor.reviewHint')}>{t('taskList.labor.review')}</Badge> : null}
        <RegistryActionButton action={action} record={{ id: orderId }} runContext={context} access={access} size='sm' showIcon={false} variant='ghost' className='h-11 pointer-fine:h-8' />
      </span>
    </li>
  )
}

/** Clocked time of one task for the office: entries outside the attendance are marked, each can be corrected with a reason (AUT-3001). */
export function TaskLaborEntries({ orderId, taskId, taskTitle }: { orderId: string; taskId: string; taskTitle: string }) {
  const access = useAccess()
  return canCorrectWorkshopLaborEntries(access) ? <TaskLaborEntriesList orderId={orderId} taskId={taskId} taskTitle={taskTitle} /> : null
}

function TaskLaborEntriesList({ orderId, taskId, taskTitle }: { orderId: string; taskId: string; taskTitle: string }) {
  const { t } = useTranslation('workshop')
  const { data: entries = NO_ENTRIES, isError } = useWorkshopTaskLaborEntries(orderId, taskId)
  const { data: settings } = useWorkshopSettings()
  const [editing, setEditing] = useState<WorkshopLaborEntry | null>(null)
  const timezone = settings?.timezone ?? FALLBACK_TIMEZONE
  const access = useActionAccess()
  const context = useMemo<TaskLaborCorrectRunContext>(() => ({ open: setEditing }), [])
  const record = useMemo(() => ({ id: orderId }), [orderId])
  const definitions = useMemo(
    () => [
      createTaskLaborCorrectAction(entries, {
        action: `${t('taskList.labor.dialogTitle')} · ${taskTitle}`,
        entry: (entry) => `${entry.employeeName} · ${formatTimeInZone(entry.startedAt, timezone) ?? '—'} – ${formatTimeInZone(entry.endedAt ?? entry.startedAt, timezone) ?? '—'}`,
      }, taskId),
    ],
    [entries, t, taskId, taskTitle, timezone],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, t('taskList.labor.title'))
  if (!isError && entries.length === 0) return null

  return (
    <div className='flex items-start gap-2' data-testid={`task-labor-entries-${taskId}`}>
      <span className={TASK_FACT_LABEL}>{t('taskList.labor.title')}</span>
      {isError ? <p role='alert' className='py-1.5 text-sm text-destructive'>{t('taskList.labor.loadFailed')}</p> : null}
      {entries.length > 0 ? (
        <ul>
          {entries.map((entry) => (
            <EntryRow key={entry.id} orderId={orderId} entry={entry} timezone={timezone} context={context} />
          ))}
        </ul>
      ) : null}
      {editing ? <CorrectDialog key={editing.id} orderId={orderId} taskId={taskId} entry={editing} timezone={timezone} onClose={() => setEditing(null)} /> : null}
    </div>
  )
}
