import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import {
  usePreviewTyreSwapReminders,
  useSendTyreSwapReminders,
  type TyreSet,
  type TyreSwapReminderPreview,
  type TyreSwapReminderSendResult,
} from '@/api/tyre-storage'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { formatDate } from '@/lib/format'

type Skipped = TyreSwapReminderPreview['skipped'][number]

const NOBODY_REASON_ID = 'tyre-reminder-nobody'

function setName(rows: TyreSet[], id: string): string {
  const row = rows.find((candidate) => candidate.id === id)
  return row ? `${row.vehiclePlate ?? row.label} · ${row.customerName ?? ''}` : id
}

function SkippedList({ rows, skipped }: { rows: TyreSet[]; skipped: Skipped[] }) {
  const { t } = useTranslation('inventory')
  if (skipped.length === 0) return null
  return (
    <section aria-labelledby="tyre-reminder-skipped" className="space-y-1">
      <h3 id="tyre-reminder-skipped" className="text-sm font-semibold">
        {t('tyreStorage.list.due.reminder.skippedTitle', { count: skipped.length })}
      </h3>
      <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
        {skipped.map((entry) => (
          <li key={entry.tyreSetId} className="flex flex-wrap justify-between gap-x-3">
            <span className="min-w-0 truncate">{setName(rows, entry.tyreSetId)}</span>
            <span className="text-muted-foreground">
              {t(`tyreStorage.list.due.reminder.reasons.${entry.reason}`, {
                date: entry.date ? formatDate(entry.date) : '',
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function PreviewBody({ rows, preview }: { rows: TyreSet[]; preview: TyreSwapReminderPreview }) {
  const { t } = useTranslation('inventory')
  return (
    <>
      <p role="status" className="text-sm font-medium">
        {t('tyreStorage.list.due.reminder.summary', { count: preview.mailCount })}
      </p>
      <SkippedList rows={rows} skipped={preview.skipped} />
      {preview.sample ? (
        <section aria-labelledby="tyre-reminder-sample" className="space-y-1">
          <h3 id="tyre-reminder-sample" className="text-sm font-semibold">
            {t('tyreStorage.list.due.reminder.sampleTitle')}
          </h3>
          <p className="text-sm font-medium">{preview.sample.subject}</p>
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 font-sans text-sm">
            {preview.sample.text}
          </pre>
        </section>
      ) : null}
    </>
  )
}

function ResultBody({ rows, result }: { rows: TyreSet[]; result: TyreSwapReminderSendResult }) {
  const { t } = useTranslation('inventory')
  return (
    <>
      <p role="status" className="text-sm font-medium">
        {t('tyreStorage.list.due.reminder.done', { count: result.sentCount })}
      </p>
      <SkippedList rows={rows} skipped={result.skipped} />
    </>
  )
}

function ErrorNote({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

type ConfirmFooterProps = {
  preview: TyreSwapReminderPreview | undefined
  sending: boolean
  onCancel: () => void
  onConfirm: (tyreSetIds: string[]) => void
}

/** Cancel and "Senden (n)" before anything was sent; says why when the preview has nobody to mail. */
function ConfirmFooter({ preview, sending, onCancel, onConfirm }: ConfirmFooterProps) {
  const { t } = useTranslation('inventory')
  const sendableIds = preview?.sendableIds ?? []
  const mailCount = preview?.mailCount ?? 0
  const nobodyReason = preview && mailCount === 0 ? t('tyreStorage.list.due.reminder.nobody') : null
  return (
    <DialogFooter className="gap-2">
      <Button variant="outline" className="min-h-11" onClick={onCancel}>
        {t('tyreStorage.list.due.reminder.cancel')}
      </Button>
      <div className="flex flex-col gap-1">
        <Button
          className="min-h-11"
          disabled={sendableIds.length === 0 || sending}
          aria-describedby={disabledReasonDescribedBy(NOBODY_REASON_ID, nobodyReason)}
          onClick={() => onConfirm(sendableIds)}
        >
          {sending
            ? t('tyreStorage.list.due.reminder.sending')
            : t('tyreStorage.list.due.reminder.confirm', { count: mailCount })}
        </Button>
        <DisabledReason id={NOBODY_REASON_ID} reason={nobodyReason} className="text-center sm:text-right" />
      </div>
    </DialogFooter>
  )
}

type Props = {
  /** The selection the reminder is for, frozen when the dialog opens. */
  tyreSetIds: string[]
  onClose: () => void
  rows: TyreSet[]
  onSent: () => void
}

/** Mounted only while open. Preview of the season-swap reminder (who is mailed, who is skipped, sample text) and the send. */
export function TyreSwapReminderDialog({ tyreSetIds, onClose, rows, onSent }: Props) {
  const { t } = useTranslation('inventory')
  const preview = usePreviewTyreSwapReminders()
  const send = useSendTyreSwapReminders()
  const { mutate: loadPreview, reset: resetPreview } = preview

  useEffect(() => {
    loadPreview(tyreSetIds)
    return () => resetPreview()
  }, [tyreSetIds, loadPreview, resetPreview])

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('tyreStorage.list.due.reminder.dialogTitle')}</DialogTitle>
            <InfoHint label={t('tyreStorage.list.due.reminder.hintLabel')}>
              {t('tyreStorage.list.due.reminder.consentNote')}
            </InfoHint>
          </div>
        </DialogHeader>

        {preview.isPending ? (
          <p className="text-sm text-muted-foreground">{t('tyreStorage.list.due.reminder.loading')}</p>
        ) : null}
        {preview.isError ? <ErrorNote message={t('tyreStorage.list.due.reminder.previewError')} /> : null}
        {send.isError ? <ErrorNote message={t('tyreStorage.list.due.reminder.sendError')} /> : null}
        {send.data ? <ResultBody rows={rows} result={send.data} /> : null}
        {preview.data && !send.data ? <PreviewBody rows={rows} preview={preview.data} /> : null}

        {send.data ? (
          <DialogFooter className="gap-2">
            <Button className="min-h-11" onClick={onClose}>
              {t('tyreStorage.list.due.reminder.close')}
            </Button>
          </DialogFooter>
        ) : (
          <ConfirmFooter
            preview={preview.data}
            sending={send.isPending}
            onCancel={onClose}
            onConfirm={(ids) => send.mutate(ids, { onSuccess: onSent })}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
