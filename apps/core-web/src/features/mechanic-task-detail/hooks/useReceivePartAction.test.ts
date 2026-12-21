import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { createHttpError } from '@/lib/error-utils'
import { useReceivePartAction } from './useReceivePartAction'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/api/mechanic', () => ({
  useReceivePart: vi.fn(),
  useReceiveAllParts: vi.fn(),
  useCancelPartRequest: vi.fn(),
}))

const mutation = (mutateAsync: ReturnType<typeof vi.fn>) => ({ mutateAsync, isPending: false, variables: undefined })

function setup(error: unknown) {
  const failing = vi.fn().mockRejectedValue(error)
  vi.mocked(mechanicApi.useReceivePart).mockReturnValue(mutation(failing) as never)
  vi.mocked(mechanicApi.useReceiveAllParts).mockReturnValue(mutation(failing) as never)
  vi.mocked(mechanicApi.useCancelPartRequest).mockReturnValue(mutation(vi.fn()) as never)
  return renderHook(() => useReceivePartAction('task-1')).result
}

describe('useReceivePartAction failures (AUT-2705)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the own text when the reservation does not exist (404), for one line and for all', async () => {
    const result = setup(createHttpError('Der Eintrag wurde nicht gefunden.', 404))
    await act(() => result.current.handleReceive('line-1'))
    await act(() => result.current.handleReceiveAll())
    expect(toast.error).toHaveBeenNthCalledWith(1, 'mechanic.taskDetail.parts.receiveToast.notFound')
    expect(toast.error).toHaveBeenNthCalledWith(2, 'mechanic.taskDetail.parts.receiveToast.notFound')
  })

  it('keeps the generic text for other failures', async () => {
    const result = setup(new Error('boom'))
    await act(() => result.current.handleReceive('line-1'))
    expect(toast.error).toHaveBeenCalledWith('mechanic.taskDetail.parts.receiveToast.failed')
  })
})
