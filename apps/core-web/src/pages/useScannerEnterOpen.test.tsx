import { renderHook } from '@testing-library/react'
import type * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useScannerEnterOpen } from './useScannerEnterOpen'

function enter(target: EventTarget = document.createElement('input'), key = 'Enter') {
    const preventDefault = vi.fn()
    return { key, target, preventDefault } as unknown as React.KeyboardEvent<HTMLElement>
}

function setup(overrides: Partial<Parameters<typeof useScannerEnterOpen<{ id: string }>>[0]> = {}) {
    const onOpen = vi.fn()
    const { result } = renderHook(() =>
        useScannerEnterOpen({
            typed: '4009026100071',
            applied: '4009026100071',
            rows: [{ id: 'a' }],
            isLoading: false,
            onOpen,
            ...overrides,
        }),
    )
    return { handler: result.current, onOpen }
}

describe('useScannerEnterOpen (AUT-1448)', () => {
    it('opens the only match on Enter', () => {
        const { handler, onOpen } = setup()
        const event = enter()
        handler(event)
        expect(onOpen).toHaveBeenCalledWith({ id: 'a' })
        expect(event.preventDefault).toHaveBeenCalled()
    })

    it.each([
        ['no match', { rows: [] }],
        ['several matches', { rows: [{ id: 'a' }, { id: 'b' }] }],
        ['list still loading', { isLoading: true }],
        ['list is for older input', { applied: '4009' }],
        ['input too short', { typed: 'ab', applied: 'ab' }],
    ])('does nothing for %s', (_label, overrides) => {
        const { handler, onOpen } = setup(overrides)
        handler(enter())
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('ignores other keys and non-input targets', () => {
        const { handler, onOpen } = setup()
        handler(enter(document.createElement('input'), 'a'))
        handler(enter(document.createElement('button')))
        expect(onOpen).not.toHaveBeenCalled()
    })
})
