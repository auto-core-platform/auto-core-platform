import { act, renderHook, waitFor } from '@testing-library/react'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { workshopKeys } from '@/api/workshop'
import { askFinishOrder } from '@/features/workshop/finish-order-gate'
import { useReportInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { registerLineEntryPage } from '@/features/workshop/settle-line-entries'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useFinishWorkshopOrder } from './useFinishWorkshopOrder'

registerGermanUiForTests()

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/features/workshop/finish-order-gate', () => ({ askFinishOrder: vi.fn() }))

const ask = vi.mocked(askFinishOrder)
const taskActions = { changeTaskStatus: vi.fn(async () => undefined), sendTaskStatus: vi.fn(async (..._args: unknown[]) => true) }
const task = (id: string, status: WorkshopTask['status']) => ({ id, title: id, status }) as WorkshopTask

let client: QueryClient
let leavePage: () => void

async function finish(tasks: WorkshopTask[]) {
  const { result } = renderHook(() =>
    useFinishWorkshopOrder({ order: { id: 'wo-1', tasks } as unknown as WorkshopOrder, tasks, taskActions: taskActions as never }),
  )
  act(() => result.current.run())
  expect(result.current.running).toBe(true)
  await waitFor(() => expect(result.current.running).toBe(false))
}

const sent = () => taskActions.sendTaskStatus.mock.calls.map(([id, status, options]) => [id, status, options])

describe('useFinishWorkshopOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    client = new QueryClient()
    leavePage = registerLineEntryPage('wo-1', { queryClient: client, hasScans: () => false, isSearching: () => false, showOpen: () => false })
    taskActions.sendTaskStatus.mockResolvedValue(true)
  })
  afterEach(() => leavePage())

  it('sets a single open task to done the usual way, which asks by itself', async () => {
    await finish([task('a', 'DONE'), task('b', 'IN_PROGRESS')])
    expect(taskActions.changeTaskStatus).toHaveBeenCalledWith('b', 'DONE')
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks once for several open tasks and sends the answers with the last one', async () => {
    ask.mockResolvedValue({ notifyCustomer: true, estimateOverrideReason: 'Kunde sagte telefonisch zu' })
    await finish([task('a', 'DONE'), task('b', 'NOT_STARTED'), task('c', 'IN_PROGRESS')])

    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]!.slice(1)).toEqual(['c', ['b', 'c']])
    expect(sent()).toEqual([
      ['b', 'DONE', expect.not.objectContaining({ reason: expect.anything() })],
      ['c', 'DONE', expect.objectContaining({ reason: 'Kunde sagte telefonisch zu', notifyCustomer: true })],
    ])
  })

  it('AUT-3886: sends a worked task as done again when declining left only done tasks', async () => {
    await finish([{ ...task('declined', 'DONE'), customer_declined_at: '2026-10-12T08:00:00.000Z' }, task('worked', 'DONE')])
    expect(taskActions.changeTaskStatus).toHaveBeenCalledWith('worked', 'DONE')
  })

  it('changes nothing when the question is cancelled', async () => {
    ask.mockResolvedValue(null)
    await finish([task('b', 'NOT_STARTED'), task('c', 'NOT_STARTED')])
    expect(taskActions.sendTaskStatus).not.toHaveBeenCalled()
  })

  it('stops at the first task that could not be saved', async () => {
    ask.mockResolvedValue({ notifyCustomer: false })
    taskActions.sendTaskStatus.mockResolvedValueOnce(false)
    await finish([task('b', 'NOT_STARTED'), task('c', 'NOT_STARTED')])
    expect(sent().map(([id]) => id)).toEqual(['b'])
  })

  it('does not finish while a line that was just left could not be saved', async () => {
    const save = new MutationObserver(client, {
      mutationKey: workshopKeys.taskLineItemsSave(),
      mutationFn: async () => Promise.reject(new Error('rejected')),
    })
    const field = document.body.appendChild(document.createElement('input'))
    field.addEventListener('blur', () => void save.mutate().catch(() => undefined))
    field.focus()

    await finish([task('b', 'NOT_STARTED')])

    expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderPage.finish.saveFailed)
    expect(taskActions.changeTaskStatus).not.toHaveBeenCalled()
    field.remove()
  })

  it.each([
    ['still runs at the click', 150],
    ['has already failed at the click', 0],
  ])('does not finish when the save of a field left by the mouse press fails: it %s', async (_case, delay) => {
    const save = new MutationObserver(client, {
      mutationKey: workshopKeys.taskLineItemsSave(),
      mutationFn: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('conflict')), delay)),
    })
    const failed = save.mutate().catch(() => undefined)
    // The click comes a moment after the press that submitted the field.
    await new Promise((resolve) => setTimeout(resolve, 30))
    if (delay === 0) await failed

    await finish([task('b', 'NOT_STARTED')])

    expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderPage.finish.saveFailed)
    expect(taskActions.changeTaskStatus).not.toHaveBeenCalled()
  })

  it('does not finish while a line field shows an error', async () => {
    const invalid = renderHook(() => useReportInvalidLineField('line-qty', true))
    await finish([task('b', 'NOT_STARTED')])
    expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderPage.finish.saveFailed)
    expect(taskActions.changeTaskStatus).not.toHaveBeenCalled()
    invalid.unmount()
  })
})
