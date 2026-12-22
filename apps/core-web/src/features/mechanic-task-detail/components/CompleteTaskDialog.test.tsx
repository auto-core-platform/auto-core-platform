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
