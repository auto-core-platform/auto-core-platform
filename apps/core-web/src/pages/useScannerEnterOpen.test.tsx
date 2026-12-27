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

describe('useScannerEnterOpen with an exact code (AUT-3144)', () => {
    const isExact = (row: Row, term: string) => row.id === term.toLowerCase()

    it('opens the exactly matching row among several hits', () => {
        const { hook, onOpen } = setup({ typed: 'AB-100', applied: 'AB-100', rows: [{ id: 'ab-1000' }, { id: 'ab-100' }], isExact })
        act(() => hook.result.current(enter()))
        expect(onOpen).toHaveBeenCalledExactlyOnceWith({ id: 'ab-100' })
    })

    it('opens a short code only on an exact match', () => {
        const exact = setup({ typed: 'a1', applied: 'a1', rows: [{ id: 'a1' }, { id: 'a10' }], isExact })
        act(() => exact.hook.result.current(enter()))
        expect(exact.onOpen).toHaveBeenCalledExactlyOnceWith({ id: 'a1' })

        const partial = setup({ typed: 'a1', applied: 'a1', rows: [{ id: 'a10' }], isExact })
        act(() => partial.hook.result.current(enter()))
        expect(partial.onOpen).not.toHaveBeenCalled()
    })

    it('does nothing when several hits have no exact match', () => {
        const { hook, onOpen } = setup({ rows: [{ id: 'a' }, { id: 'b' }], isExact })
        act(() => hook.result.current(enter()))
        expect(onOpen).not.toHaveBeenCalled()
    })
})
