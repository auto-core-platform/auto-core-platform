import { act, renderHook } from '@testing-library/react'
import type * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useScannerEnterOpen } from './useScannerEnterOpen'

type Row = { id: string }
type Options = Parameters<typeof useScannerEnterOpen<Row>>[0]

function enter(target: HTMLElement = document.createElement('input'), key = 'Enter') {
    const preventDefault = vi.fn()
    return { key, target, preventDefault } as unknown as React.KeyboardEvent<HTMLElement>
}

function setup(overrides: Partial<Options> = {}) {
    const onOpen = vi.fn()
    const base: Options = {
        typed: '4009026100071',
        applied: '4009026100071',
        rows: [{ id: 'a' }],
        isBusy: false,
        onOpen,
    }
    const hook = renderHook((props: Options) => useScannerEnterOpen(props), { initialProps: { ...base, ...overrides } })
    return { hook, onOpen, base }
}

describe('useScannerEnterOpen (AUT-1448)', () => {
    it('opens the only match on Enter', () => {
        const { hook, onOpen } = setup()
        const event = enter()
        act(() => hook.result.current(event))
        expect(onOpen).toHaveBeenCalledWith({ id: 'a' })
        expect(event.preventDefault).toHaveBeenCalled()
    })

    it.each([
        ['no match', { rows: [] }],
        ['several matches', { rows: [{ id: 'a' }, { id: 'b' }] }],
        ['input too short', { typed: 'ab', applied: 'ab' }],
    ])('does nothing for %s', (_label, overrides) => {
        const { hook, onOpen } = setup(overrides)
        act(() => hook.result.current(enter()))
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('waits for the list to settle and then opens the new row, never the previous one', () => {
        const { hook, onOpen, base } = setup({ isBusy: true, rows: [{ id: 'old' }] })
        act(() => hook.result.current(enter()))
        expect(onOpen).not.toHaveBeenCalled()
        hook.rerender({ ...base, isBusy: false, rows: [{ id: 'new' }] })
        expect(onOpen).toHaveBeenCalledExactlyOnceWith({ id: 'new' })
    })

    it('drops the pending Enter when the typed text changes meanwhile', () => {
        const { hook, onOpen, base } = setup({ isBusy: true })
        act(() => hook.result.current(enter()))
        hook.rerender({ ...base, typed: '4009026100072', applied: '4009026100072', isBusy: false })
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('does not open when a global search overrides the typed text', () => {
        const { hook, onOpen } = setup({ applied: 'something else' })
        act(() => hook.result.current(enter()))
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('ignores other keys, checkboxes and non-input targets', () => {
        const { hook, onOpen } = setup()
        const checkbox = document.createElement('input')
        checkbox.type = 'checkbox'
        act(() => {
            hook.result.current(enter(document.createElement('input'), 'a'))
            hook.result.current(enter(checkbox))
            hook.result.current(enter(document.createElement('button')))
        })
        expect(onOpen).not.toHaveBeenCalled()
    })
})
