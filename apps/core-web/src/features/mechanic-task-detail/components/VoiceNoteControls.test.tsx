import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { VoiceNoteControls } from './VoiceNoteControls'

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(cleanup)

describe('VoiceNoteControls idle state (AUT-2611)', () => {
  it('shows no explanatory hint while idle', () => {
    render(
      <VoiceNoteControls
        voiceNoteState="idle"
        voiceDraftValue=""
        voiceNoteError=""
        disabled={false}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onDraftChange={vi.fn()}
        onAcceptDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
      />,
    )
    expect(screen.queryByText(/Aufnahme starten, um eine Sprachnotiz/)).toBeNull()
  })
})
