import { cleanup, render } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MechanicArrivalNotices } from './MechanicArrivalNotices'

registerGermanUiForTests()

const queue = vi.hoisted(() => ({ data: undefined as { data: unknown[] } | undefined }))
vi.mock('@/api/mechanic', () => ({ useMechanicQueue: () => ({ data: queue.data }) }))
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))

const item = (taskId: string, title: string) =>
  ({ taskId, taskTitle: title, partLines: [] }) as unknown as MechanicQueueItem

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  queue.data = undefined
})

describe('MechanicArrivalNotices (AUT-3186)', () => {
  it('announces work that arrives after the first load, not the first load itself', () => {
    const { rerender } = render(<MechanicArrivalNotices />)
    queue.data = { data: [item('a', 'Ölwechsel')] }
    rerender(<MechanicArrivalNotices />)
    expect(toast.info).not.toHaveBeenCalled()

    queue.data = { data: [item('a', 'Ölwechsel'), item('b', 'Bremsen')] }
    rerender(<MechanicArrivalNotices />)

    expect(toast.info).toHaveBeenCalledExactlyOnceWith('Neue Arbeit: Bremsen', { id: 'mechanic-newWork-b' })
  })

  it('starts a fresh baseline after the cache was dropped', () => {
    queue.data = { data: [item('a', 'Ölwechsel')] }
    const { rerender } = render(<MechanicArrivalNotices />)
    queue.data = undefined
    rerender(<MechanicArrivalNotices />)
    queue.data = { data: [item('z', 'Anderer Standort')] }
    rerender(<MechanicArrivalNotices />)

    expect(toast.info).not.toHaveBeenCalled()
  })
})
