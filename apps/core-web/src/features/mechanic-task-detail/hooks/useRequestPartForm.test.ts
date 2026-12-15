import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { useRequestPartForm } from './useRequestPartForm'

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { max?: number }) => `${key}|${options?.max ?? ''}`,
  }),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('useRequestPartForm', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(mechanicApi.useRequestPart).mockReturnValue({ mutateAsync, isPending: false })
  })

  it.each([
    ['PART_REQUEST_DESCRIPTION_REQUIRED', 'descriptionRequired'],
    ['PART_REQUEST_DESCRIPTION_TOO_LONG', 'descriptionTooLong'],
  ])('shows a server %s at the description field, not as a toast', async (issueCode, expected) => {
    mutateAsync.mockRejectedValue({
      response: {
        status: 400,
        data: {
          code: 'PART_REQUEST_VALIDATION_FAILED',
          field_issues: [{ field: 'description', code: issueCode }],
        },
      },
    })
    const { result } = renderHook(() => useRequestPartForm('task-1'))
    act(() => result.current.updatePartForm({ description: 'y', qty: '5' }))

    await act(async () => {
      await result.current.handleRequestPartSubmit()
    })

    expect(result.current.partFormErrors).toEqual({ description: expected })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('shows a server PART_REQUEST_QTY_TOO_LARGE at the quantity field, not as a toast', async () => {
    mutateAsync.mockRejectedValue({
      response: { status: 400, data: { code: 'PART_REQUEST_QTY_TOO_LARGE', max: 999 } },
    })
    const { result } = renderHook(() => useRequestPartForm('task-1'))
    act(() => result.current.updatePartForm({ description: 'y', qty: '5' }))

    await act(async () => {
      await result.current.handleRequestPartSubmit()
    })

    expect(result.current.partFormErrors).toEqual({ qty: 'quantityMax' })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('blocks an oversized quantity client-side and sends nothing', async () => {
    const { result } = renderHook(() => useRequestPartForm('task-1'))
    act(() => result.current.updatePartForm({ description: 'y', qty: '100000000' }))

    await act(async () => {
      await result.current.handleRequestPartSubmit()
    })

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(result.current.partFormErrors).toEqual({ qty: 'quantityMax' })
  })
})
