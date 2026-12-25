import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as mechanicApi from '@/api/mechanic'
import { deWorkshop } from '@/test/de-workshop'
import { ChecklistCompleteTaskDialog } from './ChecklistCompleteTaskDialog'

vi.mock('@/api/mechanic', () => ({ useMechanicTaskChecklist: vi.fn() }))

const copy = deWorkshop.mechanic.taskDetail.complete
const item = (id: string, passed: boolean | null, notes: string | null = null) => ({
  id,
  label_snapshot: `Punkt ${id}`,
  passed,
  notes,
})

function mockChecklist(state: { items?: ReturnType<typeof item>[]; isError?: boolean }) {
  vi.mocked(mechanicApi.useMechanicTaskChecklist).mockReturnValue({
    data: state.items ? { id: 'c1', title: 'Checkliste', items: state.items } : undefined,
    isError: state.isError ?? false,
  } as unknown as ReturnType<typeof mechanicApi.useMechanicTaskChecklist>)
}

function renderDialog(overrides: Partial<Parameters<typeof ChecklistCompleteTaskDialog>[0]> = {}) {
  const props = {
    taskId: 't1',
    open: true,
    pending: false,
    savingNotes: false,
    onOpenChange: vi.fn<(open: boolean) => void>(),
    onConfirm: vi.fn<() => void>(),
    notesValue: 'Alte Notiz',
    sentText: null,
    reportPending: false,
    uploading: false,
    onReport: vi.fn<(text: string) => void>(),
    ...overrides,
  }
  render(<ChecklistCompleteTaskDialog {...props} />)
  return props
}

const confirmButton = () => screen.queryByRole('button', { name: copy.confirm })

describe('ChecklistCompleteTaskDialog (AUT-3190)', () => {
  beforeEach(() => vi.resetAllMocks())

  it('shows open points and defects, and offers the open point instead of completing', () => {
    mockChecklist({ items: [item('1', false), item('2', null), item('3', null)] })
    const props = renderDialog()

    expect(screen.getByText('2 von 3 Punkten offen, 1 Mangel')).toBeInTheDocument()
    expect(confirmButton()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.goToOpen }))
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it('asks for the note of a defect before completing', () => {
    mockChecklist({ items: [item('1', false, '  '), item('2', true)] })
    renderDialog()

    expect(screen.getByText(copy.noteMissing)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.addNote })).toBeEnabled()
    expect(confirmButton()).not.toBeInTheDocument()
  })

  it('offers to report the noted defect or to decline on purpose', () => {
    mockChecklist({ items: [item('1', false, 'rissig'), item('2', false, 'lose')] })
    const props = renderDialog({ sentText: 'Alte Notiz' })

    expect(screen.getByText('2 Punkte beantwortet, 2 Mängel')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.sendReport }))
    expect(props.onReport).toHaveBeenCalledWith('Alte Notiz\nMangel: Punkt 1 – rissig\nMangel: Punkt 2 – lose')
    expect(props.onConfirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: copy.skipReport }))
    expect(props.onConfirm).toHaveBeenCalledOnce()
  })

  it('completes normally once the defect has been reported', () => {
    mockChecklist({ items: [item('1', false, 'rissig')] })
    renderDialog({ notesValue: 'Mangel: Punkt 1 – rissig', sentText: 'Mangel: Punkt 1 – rissig' })

    expect(screen.queryByRole('button', { name: copy.sendReport })).not.toBeInTheDocument()
    expect(confirmButton()).toBeEnabled()
  })

  it('completes normally when everything is OK', () => {
    mockChecklist({ items: [item('1', true)] })
    const props = renderDialog({ notesValue: '' })

    fireEvent.click(confirmButton()!)
    expect(props.onConfirm).toHaveBeenCalledOnce()
  })

  it('names an unsent note and file and sends them before finishing (AUT-4463)', () => {
    mockChecklist({ items: [item('1', true)] })
    const onSendAndFinish = vi.fn<(text: string) => void>()
    const props = renderDialog({ unsentFileCount: 1, onSendAndFinish })

    expect(screen.getByText('Nicht gesendet: 1 Datei, Notiz')).toBeInTheDocument()
    expect(confirmButton()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.unsent.sendAndFinish }))
    expect(onSendAndFinish).toHaveBeenCalledWith('Alte Notiz')
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it('names the unsent file next to unreported defects (AUT-4463)', () => {
    mockChecklist({ items: [item('1', false, 'rissig')] })
    const props = renderDialog({ unsentFileCount: 2 })

    expect(screen.getByText('Nicht gesendet: 2 Dateien, Notiz')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.sendReport })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: copy.unsent.finishWithout }))
    expect(props.onConfirm).toHaveBeenCalledOnce()
  })

  it('blocks reporting while a photo uploads and says why', () => {
    mockChecklist({ items: [item('1', false, 'rissig')] })
    renderDialog({ uploading: true })

    for (const name of [copy.sendReport, copy.unsent.finishWithout]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(copy.uploading)
    }
  })

  it('cannot be cancelled, escaped or finished while the send runs (AUT-4463)', () => {
    mockChecklist({ items: [item('1', false, 'rissig')] })
    const props = renderDialog({ reportPending: true })

    for (const name of [deWorkshop.actions.cancel, copy.sendReport, copy.unsent.finishWithout]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(props.onOpenChange).not.toHaveBeenCalled()
  })

  it.each([
    ['loading', false, copy.checklistLoading],
    ['failed', true, copy.checklistFailed],
  ])('keeps completion disabled while the checklist is %s', (_state, isError, reason) => {
    mockChecklist({ isError })
    renderDialog()

    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription(reason)
  })
})
