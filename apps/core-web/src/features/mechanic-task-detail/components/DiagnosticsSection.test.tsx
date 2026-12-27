import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../../locales/en/workshop.json'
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
        onRetrySave={vi.fn()}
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

describe('DiagnosticsSection failed save (AUT-3187)', () => {
  const props = {
    disabled: false,
    notesValue: 'Brake line rusty',
    onNotesChange: vi.fn(),
    voiceNoteState: 'idle' as const,
    voiceDraftValue: '',
    voiceNoteError: '',
    onStartVoiceNote: vi.fn(),
    onStopVoiceNote: vi.fn(),
    onVoiceDraftChange: vi.fn(),
    onAcceptVoiceDraft: vi.fn(),
    onDiscardVoiceDraft: vi.fn(),
  }

  it.each([
    ['de', deWorkshop],
    ['en', enWorkshop],
  ])('says so and offers a retry (%s)', async (language, texts) => {
    await changeUiLanguage(language as 'de' | 'en')
    const onRetrySave = vi.fn()
    render(<DiagnosticsSection {...props} saveState="error" onRetrySave={onRetrySave} />)

    expect(screen.getByRole('alert')).toHaveTextContent(texts.mechanic.taskDetail.saveState.failed)
    fireEvent.click(screen.getByRole('button', { name: texts.mechanic.taskDetail.saveState.retry }))

    expect(onRetrySave).toHaveBeenCalledOnce()
  })

  it.each(['idle', 'saving', 'saved'] as const)('shows no retry while the state is %s', (saveState) => {
    render(<DiagnosticsSection {...props} saveState={saveState} onRetrySave={vi.fn()} />)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('DiagnosticsSection without network (AUT-3198)', () => {
  const props = {
    disabled: false,
    notesValue: 'Brake line rusty',
    onNotesChange: vi.fn(),
    onRetrySave: vi.fn(),
    voiceNoteState: 'idle' as const,
    voiceDraftValue: '',
    voiceNoteError: '',
    onStartVoiceNote: vi.fn(),
    onStopVoiceNote: vi.fn(),
    onVoiceDraftChange: vi.fn(),
    onAcceptVoiceDraft: vi.fn(),
    onDiscardVoiceDraft: vi.fn(),
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['de', deWorkshop, 'saving'],
    ['en', enWorkshop, 'error'],
  ] as const)('says that an unsaved note waits for the connection (%s, %s)', async (language, texts, saveState) => {
    await changeUiLanguage(language)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    render(<DiagnosticsSection {...props} saveState={saveState} />)

    expect(screen.getByRole('status')).toHaveTextContent(texts.mechanic.taskDetail.saveState.waiting)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(texts.mechanic.taskDetail.saveState.saving)).toBeNull()
  })
})

describe('DiagnosticsSection safety defect mark (AUT-3197)', () => {
  const props = {
    disabled: false,
    saveState: 'idle' as const,
    notesValue: 'Traggelenk ausgeschlagen',
    onNotesChange: vi.fn(),
    onRetrySave: vi.fn(),
    voiceNoteState: 'idle' as const,
    voiceDraftValue: '',
    voiceNoteError: '',
    onStartVoiceNote: vi.fn(),
    onStopVoiceNote: vi.fn(),
    onVoiceDraftChange: vi.fn(),
    onAcceptVoiceDraft: vi.fn(),
    onDiscardVoiceDraft: vi.fn(),
  }

  it.each([
    ['de', deWorkshop, false],
    ['en', enWorkshop, true],
  ] as const)('toggles with one tap (%s)', async (language, texts, pressed) => {
    await changeUiLanguage(language)
    const onChange = vi.fn()
    const finding = { canSubmit: true, pending: false, sent: null, onSubmit: vi.fn(), safety: { marked: pressed, onChange } }
    render(<DiagnosticsSection {...props} finding={finding} />)

    const toggle = screen.getByRole('button', { name: texts.mechanic.taskDetail.diagnostics.safetyDefect })
    expect(toggle).toHaveAttribute('aria-pressed', String(pressed))
    expect(toggle).toHaveClass('min-h-11')
    fireEvent.click(toggle)

    expect(onChange).toHaveBeenCalledWith(!pressed)
  })
})

describe('DiagnosticsSection send reason (AUT-3208)', () => {
  const send = { canSubmit: true, pending: false, sent: null, onSubmit: vi.fn() }
  const props = {
    disabled: false,
    saveState: 'idle' as const,
    notesValue: '',
    onNotesChange: vi.fn(),
    onRetrySave: vi.fn(),
    voiceNoteState: 'idle' as const,
    voiceDraftValue: '',
    voiceNoteError: '',
    onStartVoiceNote: vi.fn(),
    onStopVoiceNote: vi.fn(),
    onVoiceDraftChange: vi.fn(),
    onAcceptVoiceDraft: vi.fn(),
    onDiscardVoiceDraft: vi.fn(),
  }

  it.each([
    ['de', deWorkshop.mechanic.taskDetail],
    ['en', enWorkshop.mechanic.taskDetail],
  ] as const)('shows the reason under the disabled send button (%s)', async (language, texts) => {
    await changeUiLanguage(language)
    render(<DiagnosticsSection {...props} finding={{ ...send, canSubmit: false, blockedReason: 'textForPhotos' }} />)

    const reason = texts.finding.blocked.textForPhotos
    expect(screen.getByRole('button', { name: texts.diagnostics.sendFinding })).toHaveAccessibleDescription(reason)
    expect(screen.getByText(reason)).toBeVisible()
  })

  it('shows no reason while sending is possible', async () => {
    await changeUiLanguage('en')
    render(<DiagnosticsSection {...props} finding={send} />)

    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })
})
