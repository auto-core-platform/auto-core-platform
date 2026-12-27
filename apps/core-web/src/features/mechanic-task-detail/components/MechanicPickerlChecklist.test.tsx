import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as mechanicApi from '@/api/mechanic'
import type { MechanicTaskDetail } from '@/api/mechanic'
import deWorkshop from '../../../../../../locales/de/workshop.json'

import { MechanicPickerlChecklist } from './MechanicPickerlChecklist'

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('./MechanicTaskInspectionChecklist', () => ({
  MechanicTaskInspectionChecklist: () => <p>checklist</p>,
}))

const copy = deWorkshop.mechanic.taskDetail.checklist
const task = (overrides: Partial<MechanicTaskDetail>) =>
  ({ taskId: 't1', taskTitle: '§57a-Begutachtung', isPickerlTask: true, hasPickerlChecklist: false, ...overrides }) as MechanicTaskDetail
const mutate = vi.fn()

describe('MechanicPickerlChecklist (AUT-3204)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(mechanicApi.useAddMechanicTaskChecklist).mockReturnValue({ mutate, isPending: false } as never)
  })

  it('offers to add the missing checklist of a §57a task', () => {
    render(<MechanicPickerlChecklist task={task({})} readOnly={false} />)

    expect(screen.getByText(copy.missing)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.add }))

    expect(mutate).toHaveBeenCalledWith('t1', expect.anything())
  })

  it('shows the translated error when adding fails', () => {
    mutate.mockImplementation((_id, options) => options.onError(new Error('nope')))
    render(<MechanicPickerlChecklist task={task({})} readOnly={false} />)

    fireEvent.click(screen.getByRole('button', { name: copy.add }))

    expect(toast.error).toHaveBeenCalledWith(copy.addError)
  })

  it('shows the checklist of any task that has one', () => {
    render(<MechanicPickerlChecklist task={task({ isPickerlTask: false, hasPickerlChecklist: true })} readOnly={false} />)

    expect(screen.getByText('checklist')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    ['another task titled like a §57a task', { isPickerlTask: false }, false],
    ['a completed §57a task', {}, true],
  ])('offers nothing for %s', (_case, overrides, readOnly) => {
    const { container } = render(<MechanicPickerlChecklist task={task(overrides)} readOnly={readOnly} />)

    expect(container).toBeEmptyDOMElement()
  })
})
