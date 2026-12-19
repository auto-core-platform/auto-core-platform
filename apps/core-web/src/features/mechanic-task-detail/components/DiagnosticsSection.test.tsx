import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { DiagnosticsSection } from './DiagnosticsSection'

afterEach(cleanup)

describe('DiagnosticsSection notes field (AUT-2695)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })

  it('names the textarea after the section heading', () => {
    render(
      <DiagnosticsSection
        disabled={false}
        saveState='idle'
        notesValue=''
        onNotesChange={vi.fn()}
        voiceNoteState='idle'
        voiceDraftValue=''
        voiceNoteError=''
        onStartVoiceNote={vi.fn()}
        onStopVoiceNote={vi.fn()}
        onVoiceDraftChange={vi.fn()}
        onAcceptVoiceDraft={vi.fn()}
        onDiscardVoiceDraft={vi.fn()}
      />,
    )
    const title = deWorkshop.mechanic.taskDetail.diagnostics.title
    expect(screen.getByRole('textbox', { name: title })).toBeInTheDocument()
  })
})
