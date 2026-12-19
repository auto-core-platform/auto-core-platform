import { act, renderHook } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { createWorkOrderCreateAction } from './page-control-actions'
import { useMountedPageActions, usePublishPageActions } from './use-current-record-actions'

const t = ((key: string) => key) as unknown as TFunction<never>
const definitions = [createWorkOrderCreateAction(t as never)]
const record = {}

describe('page actions in Cmd+K (AUT-2724)', () => {
  it('lists the actions of a mounted control and removes them when it unmounts', () => {
    const openCreate = vi.fn()
    const context = { openCreate }
    const palette = renderHook(() => useMountedPageActions())
    const control = renderHook(() => usePublishPageActions(definitions, record, context, accessForRole('ADMIN')))

    expect(palette.result.current.map((item) => item.id)).toEqual(['workOrder.create'])
    act(() => palette.result.current[0].onSelect())
    expect(openCreate).toHaveBeenCalledTimes(1)

    control.unmount()
    expect(palette.result.current).toEqual([])
  })

  it('lists an action once when two mounted controls offer it', () => {
    const context = { openCreate: vi.fn() }
    const palette = renderHook(() => useMountedPageActions())
    const first = renderHook(() => usePublishPageActions(definitions, record, context, accessForRole('ADMIN')))
    const second = renderHook(() => usePublishPageActions(definitions, record, context, accessForRole('ADMIN')))

    expect(palette.result.current).toHaveLength(1)

    first.unmount()
    expect(palette.result.current).toHaveLength(1)
    second.unmount()
    expect(palette.result.current).toHaveLength(0)
  })

  it('offers nothing to a member without the permission', () => {
    const palette = renderHook(() => useMountedPageActions())
    renderHook(() => usePublishPageActions(definitions, record, { openCreate: vi.fn() }, accessForRole('ACCOUNTING')))

    expect(palette.result.current).toEqual([])
  })
})
