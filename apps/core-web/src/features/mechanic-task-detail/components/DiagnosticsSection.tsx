import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { Button } from '@/components/ui/button'
import { FINDING_NOTES_ID } from '../constants'
import type { SaveState, VoiceNoteState } from '../types'
import { SaveStateIndicator } from './SaveStateIndicator'
import { VoiceNoteControls } from './VoiceNoteControls'
import { Textarea } from '@/components/ui/textarea'

const FINDING_NOTES_TITLE_ID = 'finding-notes-title'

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
  submitFindingPending?: boolean
  sentFinding?: { sentAt: string; status: string } | null
  onSubmitFinding?: () => void
  safetyDefect?: boolean
  onSafetyDefectChange?: (value: boolean) => void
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
  if (state !== 'error') return null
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
  pending,
  sentFinding,
  onSubmit,
  safetyDefect,
  onSafetyDefectChange,
}: {
  canSubmit: boolean
  pending: boolean
  sentFinding: SentFinding | null
  onSubmit?: () => void
  safetyDefect: boolean
  onSafetyDefectChange?: (value: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  if (!onSubmit) return null
  let label = t('mechanic.taskDetail.diagnostics.sendFinding')
  if (pending) label = t('mechanic.taskDetail.diagnostics.sending')
  else if (sentFinding) label = t('mechanic.taskDetail.diagnostics.sendAddition')

  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
      {sentFinding && <SentFindingNote sentFinding={sentFinding} />}
      {onSafetyDefectChange && (
        <Button
          type="button"
          variant={safetyDefect ? 'destructive' : 'outline'}
          className="min-h-11"
          aria-pressed={safetyDefect}
          disabled={pending}
          data-action-exempt="ui-state"
          onClick={() => onSafetyDefectChange(!safetyDefect)}
        >
          <AlertTriangle className="mr-2 h-4 w-4" aria-hidden />
          {t('mechanic.taskDetail.diagnostics.safetyDefect')}
        </Button>
      )}
      <Button type="button" className="min-h-11" disabled={!canSubmit || pending} onClick={onSubmit}>
        {label}
      </Button>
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
  submitFindingPending = false,
  sentFinding = null,
  onSubmitFinding,
  safetyDefect = false,
  onSafetyDefectChange,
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
          pending={submitFindingPending}
          sentFinding={sentFinding}
          onSubmit={onSubmitFinding}
          safetyDefect={safetyDefect}
          onSafetyDefectChange={onSafetyDefectChange}
        />
      </CardContent>
    </Card>
  )
}
