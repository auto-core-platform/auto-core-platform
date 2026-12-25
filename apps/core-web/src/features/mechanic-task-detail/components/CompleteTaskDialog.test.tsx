import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import { CompleteTaskDialog } from './CompleteTaskDialog'

const copy = deWorkshop.mechanic.taskDetail.complete

describe('CompleteTaskDialog', () => {
  it('asks before completing and only confirms on the explicit button', () => {
    const onConfirm = vi.fn<() => void>()
    render(<CompleteTaskDialog open pending={false} savingNotes={false} onOpenChange={vi.fn()} onConfirm={onConfirm} />)
    expect(screen.getByText(copy.title)).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: copy.confirm }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('disables confirm while pending', () => {
    render(<CompleteTaskDialog open pending savingNotes={false} onOpenChange={vi.fn()} onConfirm={vi.fn()} />)
    expect(screen.getByRole('button', { name: copy.confirm })).toBeDisabled()
  })

  it('cancel closes without confirming', () => {
    const onConfirm = vi.fn<() => void>()
    const onOpenChange = vi.fn<(open: boolean) => void>()
    render(<CompleteTaskDialog open pending={false} savingNotes={false} onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.actions.cancel }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

function renderUnsent(unsent: Partial<{ notes: string; sentText: string | null; fileCount: number; uploading: boolean }>) {
  const onConfirm = vi.fn<() => void>()
  const onSendAndFinish = vi.fn<(text: string) => void>()
  render(
    <CompleteTaskDialog
      open
      pending={false}
      savingNotes={false}
      onOpenChange={vi.fn()}
      onConfirm={onConfirm}
      onSendAndFinish={onSendAndFinish}
      unsent={{ notes: '', sentText: null, fileCount: 0, uploading: false, ...unsent }}
    />,
  )
  return { onConfirm, onSendAndFinish }
}

const button = (name: string) => screen.getByRole('button', { name })

describe('CompleteTaskDialog with unsent work (AUT-4463)', () => {
  it('asks for a line before an unsent photo can be sent', () => {
    const { onSendAndFinish, onConfirm } = renderUnsent({ fileCount: 1 })
    expect(screen.getByText('Nicht gesendet: 1 Datei')).toBeInTheDocument()
    expect(button(copy.unsent.sendAndFinish)).toBeDisabled()
    expect(button(copy.unsent.sendAndFinish)).toHaveAccessibleDescription(copy.unsent.textMissing)
    expect(screen.queryByRole('button', { name: copy.confirm })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(copy.unsent.textLabel), { target: { value: ' Manschette gerissen ' } })
    fireEvent.click(button(copy.unsent.sendAndFinish))
    expect(onSendAndFinish).toHaveBeenCalledWith('Manschette gerissen')
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('adds the line for a new photo to an already sent note', () => {
    const { onSendAndFinish } = renderUnsent({ fileCount: 1, notes: 'Bremse ok', sentText: 'Bremse ok' })
    fireEvent.change(screen.getByLabelText(copy.unsent.textLabel), { target: { value: 'Foto hinten' } })
    fireEvent.click(button(copy.unsent.sendAndFinish))
    expect(onSendAndFinish).toHaveBeenCalledWith('Bremse ok\nFoto hinten')
  })

  it('names an unsent note and offers to send it or to finish without', () => {
    const { onSendAndFinish, onConfirm } = renderUnsent({ notes: 'Achsmanschette gerissen' })
    expect(screen.getByText('Nicht gesendet: Notiz')).toBeInTheDocument()
    expect(screen.queryByLabelText(copy.unsent.textLabel)).not.toBeInTheDocument()
    fireEvent.click(button(copy.unsent.sendAndFinish))
    expect(onSendAndFinish).toHaveBeenCalledWith('Achsmanschette gerissen')
    fireEvent.click(button(copy.unsent.finishWithout))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('shows the plain confirmation when nothing is open', () => {
    renderUnsent({ notes: 'Bremse ok', sentText: 'Bremse ok' })
    expect(button(copy.confirm)).toBeEnabled()
    expect(screen.queryByRole('button', { name: copy.unsent.sendAndFinish })).not.toBeInTheDocument()
  })

  it('waits for a running upload and says why', () => {
    renderUnsent({ uploading: true })
    expect(button(copy.unsent.finishWithout)).toBeDisabled()
    expect(button(copy.unsent.sendAndFinish)).toHaveAccessibleDescription(copy.uploading)
  })
})
