import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import { CompleteTaskDialog } from './CompleteTaskDialog'
import { ClockInStartDialog } from './ClockInStartDialog'
import { PauseTaskDialog } from './PauseTaskDialog'
import { SwitchTaskDialog } from './SwitchTaskDialog'

// The clock-in sheet reads the attendance (AUT-3004).
vi.mock('@/api/hr', () => ({ useHrMeClock: () => ({ data: undefined, isFetchedAfterMount: true }) }))

type Props = { pending: boolean; savingNotes: boolean; onOpenChange: (open: boolean) => void }

const dialogs: [string, (props: Props) => ReactElement][] = [
  ['complete', (props) => <CompleteTaskDialog open onConfirm={vi.fn()} {...props} />],
  ['pause', (props) => <PauseTaskDialog open onConfirm={vi.fn()} {...props} />],
  ['clock-in start', (props) => <ClockInStartDialog open onConfirm={vi.fn()} {...props} />],
  [
    'switch',
    (props) => (
      <SwitchTaskDialog
        open
        selectedReason="WAITING_PARTS"
        runningTask={undefined}
        retrying={false}
        onSelectReason={vi.fn()}
        onConfirm={vi.fn()}
        pending={props.pending}
        onOpenChange={props.onOpenChange}
      />
    ),
  ],
]

describe.each(dialogs)('%s dialog while the notes are still being saved (AUT-3187)', (_name, dialog) => {
  it('can neither be cancelled nor escaped', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>()
    render(dialog({ pending: true, savingNotes: true, onOpenChange }))
    const cancel = screen.getByRole('button', { name: deWorkshop.actions.cancel })
    expect(cancel).toBeDisabled()
    fireEvent.click(cancel)
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('closes on Escape before anything is confirmed', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>()
    render(dialog({ pending: false, savingNotes: false, onOpenChange }))
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe.each(dialogs.slice(0, 3))('%s dialog while its own request runs (AUT-3187)', (_name, dialog) => {
  it('can still be closed, so a hung request does not trap the mechanic', () => {
    const onOpenChange = vi.fn<(open: boolean) => void>()
    render(dialog({ pending: true, savingNotes: false, onOpenChange }))
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.actions.cancel }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
