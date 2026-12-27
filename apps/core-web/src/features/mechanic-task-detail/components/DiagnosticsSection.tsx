import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { FindingBlockedReason } from '../hooks/useSubmitMechanicFinding'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { FINDING_NOTES_ID } from '../constants'
import type { SaveState, VoiceNoteState } from '../types'
import { SaveStateIndicator } from './SaveStateIndicator'
import { VoiceNoteControls } from './VoiceNoteControls'
import { Textarea } from '@/components/ui/textarea'

const FINDING_NOTES_TITLE_ID = 'finding-notes-title'
const SEND_REASON_ID = 'finding-send-reason'

type DiagnosticsSectionProps = {
  notesValue: string
  saveState: SaveState
  disabled: boolean
  onNotesChange: (value: string) => void
  onRetrySave: () => void
  voiceNoteState: VoiceNoteState
  voiceDraftValue: string
  voiceNoteError: string
  onStartVoiceNote: () => void
  onStopVoiceNote: () => void
  onVoiceDraftChange: (value: string) => void
  onAcceptVoiceDraft: () => void
  onDiscardVoiceDraft: () => void
  canSubmitFinding?: boolean
  sendBlockedReason?: FindingBlockedReason | null
  submitFindingPending?: boolean
  sentFinding?: { sentAt: string; status: string } | null
  onSubmitFinding?: () => void
  mediaSlot?: ReactNode
}

type SentFinding = NonNullable<DiagnosticsSectionProps['sentFinding']>

function findingStatusLabel(t: TFunction<'workshop'>, status: string): string {
  switch (status) {
    case 'APPROVED':
      return t('mechanic.taskDetail.finding.status.APPROVED')
    case 'REJECTED':
      return t('mechanic.taskDetail.finding.status.REJECTED')
    case 'EXPIRED':
      return t('mechanic.taskDetail.finding.status.EXPIRED')
    case 'EXECUTED':
      return t('mechanic.taskDetail.finding.status.EXECUTED')
    case 'FAILED':
      return t('mechanic.taskDetail.finding.status.FAILED')
    default:
      return t('mechanic.taskDetail.finding.status.PENDING')
  }
}

function SentFindingNote({ sentFinding }: { sentFinding: SentFinding }) {
  const { t } = useTranslation('workshop')
  const time = formatTimeInZone(sentFinding.sentAt, DEFAULT_TIME_ZONE) ?? ''
  const status = findingStatusLabel(t, sentFinding.status)
  return (
    <p className="text-sm text-muted-foreground" role="status">
      {t('mechanic.taskDetail.finding.sentAt', { time })} – {status}
    </p>
  )
}

function NotesSaveFailed({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const online = useOnlineStatus()
  // Offline a retry cannot work; the header says that the note waits for the connection.
  if (state !== 'error' || !online) return null
  return (
    <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-destructive">{t('mechanic.taskDetail.saveState.failed')}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
        {t('mechanic.taskDetail.saveState.retry')}
      </Button>
    </div>
  )
}

function FindingSubmitRow({
  canSubmit,
  blockedReason,
  pending,
  sentFinding,
  onSubmit,
}: {
  canSubmit: boolean
  blockedReason: FindingBlockedReason | null
  pending: boolean
  sentFinding: SentFinding | null
  onSubmit?: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!onSubmit) return null
  let label = t('mechanic.taskDetail.diagnostics.sendFinding')
  if (pending) label = t('mechanic.taskDetail.diagnostics.sending')
  else if (sentFinding) label = t('mechanic.taskDetail.diagnostics.sendAddition')

  const reason = blockedReason ? t(`mechanic.taskDetail.finding.blocked.${blockedReason}`) : null

  return (
    <div className="mt-4 flex flex-wrap items-start justify-end gap-3">
      {sentFinding && <SentFindingNote sentFinding={sentFinding} />}
      <div className="flex flex-col items-end gap-1">
        <Button
          type="button"
          className="min-h-11"
          disabled={!canSubmit || pending}
          aria-describedby={disabledReasonDescribedBy(SEND_REASON_ID, reason)}
          onClick={onSubmit}
        >
          {label}
        </Button>
        <DisabledReason id={SEND_REASON_ID} reason={reason} />
      </div>
    </div>
  )
}

export function DiagnosticsSection({
  notesValue,
  saveState,
  disabled,
  onNotesChange,
  onRetrySave,
  voiceNoteState,
  voiceDraftValue,
  voiceNoteError,
  onStartVoiceNote,
  onStopVoiceNote,
  onVoiceDraftChange,
  onAcceptVoiceDraft,
  onDiscardVoiceDraft,
  canSubmitFinding = false,
  sendBlockedReason = null,
  submitFindingPending = false,
  sentFinding = null,
  onSubmitFinding,
  mediaSlot = null,
}: DiagnosticsSectionProps) {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle id={FINDING_NOTES_TITLE_ID} className="text-base">{t('mechanic.taskDetail.diagnostics.title')}</CardTitle>
          <SaveStateIndicator state={saveState} />
        </div>
      </CardHeader>
      <CardContent>
        <VoiceNoteControls
          voiceNoteState={voiceNoteState}
          voiceDraftValue={voiceDraftValue}
          voiceNoteError={voiceNoteError}
          disabled={disabled}
          onStart={onStartVoiceNote}
          onStop={onStopVoiceNote}
          onDraftChange={onVoiceDraftChange}
          onAcceptDraft={onAcceptVoiceDraft}
          onDiscardDraft={onDiscardVoiceDraft}
        />
        <Textarea
          id={FINDING_NOTES_ID}
          aria-labelledby={FINDING_NOTES_TITLE_ID}
          value={notesValue}
          onChange={(event) => onNotesChange(event.target.value)}
          placeholder={t('mechanic.taskDetail.diagnostics.placeholder')}
          rows={5}
          className="min-h-11 w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
          disabled={disabled}
        />
        <NotesSaveFailed state={saveState} onRetry={onRetrySave} />
        <div className="mt-4 empty:hidden">{mediaSlot}</div>
        <FindingSubmitRow
          canSubmit={canSubmitFinding}
          blockedReason={sendBlockedReason}
          pending={submitFindingPending}
          sentFinding={sentFinding}
          onSubmit={onSubmitFinding}
        />
      </CardContent>
    </Card>
  )
}
