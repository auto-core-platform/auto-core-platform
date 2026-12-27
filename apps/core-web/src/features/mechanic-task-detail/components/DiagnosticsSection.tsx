import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { FindingBlockedReason } from '../hooks/useSubmitMechanicFinding'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { FINDING_NOTES_ID } from '../constants'
import type { SaveState, VoiceNoteState } from '../types'
import { SaveStateIndicator } from './SaveStateIndicator'
import { SentFindingNote, type FindingNoteValue } from './SentFindingNote'
import { VoiceNoteControls } from './VoiceNoteControls'
import { Textarea } from '@/components/ui/textarea'

const FINDING_NOTES_TITLE_ID = 'finding-notes-title'
const SEND_REASON_ID = 'finding-send-reason'

/** The "Sicherheitsmangel" toggle of the finding to send (AUT-3197). */
type SafetyMark = { marked: boolean; onChange: (marked: boolean) => void }

/** Sending the notes to the advisor as a finding. */
type FindingSend = {
  canSubmit: boolean
  /** Shown under the disabled send button (AUT-3208). */
  blockedReason?: FindingBlockedReason | null
  pending: boolean
  sent: FindingNoteValue | null
  onSubmit: () => void
  safety?: SafetyMark
}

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
  finding?: FindingSend
  mediaSlot?: ReactNode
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

function FindingSubmitRow({ finding }: { finding?: FindingSend }) {
  const { t } = useTranslation('workshop')
  if (!finding) return null
  const { canSubmit, blockedReason, pending, sent, onSubmit, safety } = finding
  let label = t('mechanic.taskDetail.diagnostics.sendFinding')
  if (pending) label = t('mechanic.taskDetail.diagnostics.sending')
  else if (sent) label = t('mechanic.taskDetail.diagnostics.sendAddition')

  const reason = blockedReason ? t(`mechanic.taskDetail.finding.blocked.${blockedReason}`) : null

  return (
    <div className="mt-4 flex flex-wrap items-start justify-end gap-3">
      {sent && <SentFindingNote sentFinding={sent} />}
      {safety && (
        <Button
          type="button"
          variant={safety.marked ? 'destructive' : 'outline'}
          className="min-h-11"
          aria-pressed={safety.marked}
          disabled={pending}
          data-action-exempt="ui-state"
          onClick={() => safety.onChange(!safety.marked)}
        >
          <AlertTriangle className="mr-2 h-4 w-4" aria-hidden />
          {t('mechanic.taskDetail.diagnostics.safetyDefect')}
        </Button>
      )}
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
  finding,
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
        <FindingSubmitRow finding={finding} />
      </CardContent>
    </Card>
  )
}
