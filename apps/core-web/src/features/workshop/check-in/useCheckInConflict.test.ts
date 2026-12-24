import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useCheckInConflict } from './useCheckInConflict'

it('closes only the conflict that was answered', () => {
  const { result } = renderHook(() => useCheckInConflict())
  act(() => result.current.openConflict(false))
  const first = result.current.conflict!.id
  act(() => result.current.openConflict(false))
  act(() => result.current.closeConflict(first))

  expect(result.current.conflict).not.toBeNull()
  expect(result.current.isConflictOpen()).toBe(true)
})

it('keeps the dialog of a completed check-in when a photo reports a conflict too', () => {
  const { result } = renderHook(() => useCheckInConflict())
  act(() => result.current.openConflict(true))
  act(() => result.current.openConflict(false))

  expect(result.current.conflict?.completedRemotely).toBe(true)
})
