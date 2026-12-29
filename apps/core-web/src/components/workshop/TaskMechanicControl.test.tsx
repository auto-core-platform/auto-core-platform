import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import type { EntityActionChild } from '@/features/actions/entity-action'
import { createTaskMechanicAction, type TaskMechanicRunContext } from '@/features/actions/task-mechanic-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TaskMechanicControl } from './TaskMechanicControl'

const mutateAsync = vi.fn()
const confirm = vi.fn()
const state = { role: 'OWNER', loaded: true }

vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync, isPending: false, variables: undefined }),
  useWorkshopResources: () => ({
    data: state.loaded
      ? {
          mechanics: [
            { id: 'anna', name: 'Anna Elektrik', isActive: true },
            { id: 'bernd', name: 'Bernd Bremse', isActive: true },
            { id: 'ina', name: 'Ina Weg', isActive: false },
          ],
          bays: [],
        }
      : undefined,
  }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role as never) }))
vi.mock('@/features/actions/action-confirm-host', () => ({ requestEntityActionConfirm: (request: unknown) => confirm(request) }))

registerGermanUiForTests()

const order = (patch: Partial<WorkshopOrder> = {}) =>
  ({ id: 'wo-1', status: 'IN_PROGRESS', mechanicId: 'anna', ...patch }) as WorkshopOrder
const task = (mechanicId: string | null = null) => ({ id: 'task-1', title: 'Bremsen', mechanic_id: mechanicId }) as WorkshopTask

async function choose(name: string) {
  fireEvent.click(screen.getByTestId('task-mechanic-picker-task-1'))
  fireEvent.click(await screen.findByRole('option', { name }))
}

describe('TaskMechanicControl (AUT-4739)', () => {
  beforeEach(() => {
    state.role = 'OWNER'
    state.loaded = true
    mutateAsync.mockReset().mockResolvedValue({})
    confirm.mockReset()
  })
  afterEach(cleanup)

  it('shows the mechanic of the order without an own one, named for screen readers', () => {
    render(<TaskMechanicControl order={order()} task={task()} />)
    const picker = screen.getByTestId('task-mechanic-picker-task-1')
    expect(picker).toHaveTextContent('Anna Elektrik')
    expect(picker).toHaveClass('text-foreground')
    expect(picker).toHaveAccessibleName('Mechaniker: Anna Elektrik')
  })

  it('shows an own mechanic in normal colour, also an inactive one', () => {
    render(<TaskMechanicControl order={order()} task={task('ina')} />)
    const picker = screen.getByTestId('task-mechanic-picker-task-1')
    expect(picker).toHaveTextContent('Ina Weg')
    expect(picker).toHaveClass('text-foreground')
  })

  it('offers "Wie Auftrag" first, then the active mechanics, and saves the choice', async () => {
    render(<TaskMechanicControl order={order()} task={task()} />)
    fireEvent.click(screen.getByTestId('task-mechanic-picker-task-1'))
    const options = await screen.findAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['Wie Auftrag', 'Anna Elektrik', 'Bernd Bremse'])
    fireEvent.click(options[2])
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'wo-1', taskId: 'task-1', mechanicId: 'bernd' })
  })

  it('removes the own mechanic with "Wie Auftrag"', async () => {
    render(<TaskMechanicControl order={order()} task={task('bernd')} />)
    await choose('Wie Auftrag')
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'wo-1', taskId: 'task-1', mechanicId: null })
  })

  it('asks while time is running and ends it only after the confirmation', async () => {
    mutateAsync.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'WORKSHOP_TASK_LABOR_RUNNING', mechanicName: 'Anna Elektrik' } },
    })
    render(<TaskMechanicControl order={order()} task={task()} />)
    await choose('Bernd Bremse')

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(confirm.mock.calls[0][0]).toMatchObject({
      description: 'Anna Elektrik arbeitet gerade daran. Zeit beenden und Mechaniker ändern?',
    })
    expect(mutateAsync).toHaveBeenCalledTimes(1)

    confirm.mock.calls[0][0].onConfirm()
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenLastCalledWith({
        orderId: 'wo-1',
        taskId: 'task-1',
        mechanicId: 'bernd',
        endOpenLabor: true,
      }),
    )
  })

  it.each(['INVOICED', 'CANCELLED'] as const)('offers no change on a %s order', (status) => {
    render(<TaskMechanicControl order={order({ status })} task={task()} />)
    expect(screen.queryByTestId('task-mechanic-picker-task-1')).toBeNull()
    expect(screen.getByTestId('task-mechanic-task-1')).toHaveTextContent('Anna Elektrik')
  })

  it('offers no change without the right to assign mechanics', () => {
    state.role = 'TECH'
    render(<TaskMechanicControl order={order()} task={task()} />)
    expect(screen.queryByTestId('task-mechanic-picker-task-1')).toBeNull()
  })

  it('offers "Zuweisen" in grey when nobody is set', () => {
    render(<TaskMechanicControl order={order({ mechanicId: null })} task={task()} />)
    const picker = screen.getByTestId('task-mechanic-picker-task-1')
    expect(picker).toHaveTextContent('Zuweisen')
    expect(picker).toHaveClass('text-muted-foreground')
    expect(picker).toHaveAccessibleName('Mechaniker: Nicht zugewiesen')
  })

  it('says unassigned only when nobody is set, not when names are unknown', () => {
    state.loaded = false
    state.role = 'TECH'
    const { rerender } = render(<TaskMechanicControl order={order()} task={task()} />)
    expect(screen.getByTestId('task-mechanic-task-1')).not.toHaveTextContent('Nicht zugewiesen')
    rerender(<TaskMechanicControl order={order({ mechanicId: null })} task={task()} />)
    expect(screen.getByTestId('task-mechanic-task-1')).toHaveTextContent('Nicht zugewiesen')
  })

  it('has English texts', async () => {
    await changeUiLanguage('en')
    render(<TaskMechanicControl order={order()} task={task()} />)
    expect(screen.getByTestId('task-mechanic-picker-task-1')).toHaveAccessibleName('Mechanic: Anna Elektrik')
  })
})

describe('task mechanic in Cmd+K (AUT-4739)', () => {
  const build = (locked: boolean) =>
    createTaskMechanicAction([task('bernd')], locked, [{ id: 'bernd', name: 'Bernd Bremse' }], {
      action: 'change',
      likeOrder: 'like',
    })

  it('offers per task "like the order" and the mechanics, without the current one', () => {
    const changeMechanic = vi.fn()
    const perTask = build(false).children as Array<{ children: EntityActionChild<{ id: string }, TaskMechanicRunContext>[] }>
    const [likeOrder, bernd] = perTask[0].children
    expect(likeOrder.isEnabled?.({ id: 'wo-1' })).toBe(true)
    expect(bernd.isEnabled?.({ id: 'wo-1' })).toBe(false)
    void likeOrder.run?.({ id: 'wo-1' }, { changeMechanic })
    expect(changeMechanic).toHaveBeenCalledWith('task-1', null)
  })

  it('is off on a locked order', () => {
    expect(build(true).isEnabled({ id: 'wo-1' })).toBe(false)
  })
})
