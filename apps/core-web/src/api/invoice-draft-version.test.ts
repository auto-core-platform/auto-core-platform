import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { saveInvoiceDraftInOrder, trackInvoiceDraftVersion, useInvoiceDraftConflict } from './invoice-draft-version'
import type { Invoice } from './types'

const saved = (updatedAt: string) => ({ updatedAt }) as Invoice

describe('invoice draft version (AUT-3323)', () => {
  it('sends queued saves one after the other, each with the version of the previous one', async () => {
    trackInvoiceDraftVersion('inv-queue', 'v1')
    let finishFirst: (invoice: Invoice) => void = () => undefined
    const first = vi.fn(() => new Promise<Invoice>((resolve) => (finishFirst = resolve)))
    const second = vi.fn(async () => saved('v3'))

    const firstRun = saveInvoiceDraftInOrder('inv-queue', undefined, first)
    const secondRun = saveInvoiceDraftInOrder('inv-queue', undefined, second)
    await vi.waitFor(() => expect(first).toHaveBeenCalledWith('v1'))
    expect(second).not.toHaveBeenCalled()
    finishFirst(saved('v2'))
    await Promise.all([firstRun, secondRun])

    expect(second).toHaveBeenCalledWith('v2')
  })

  it('skips a save that was aborted while it waited', async () => {
    trackInvoiceDraftVersion('inv-abort', 'v1')
    const controller = new AbortController()
    const send = vi.fn(async () => saved('v2'))

    const run = saveInvoiceDraftInOrder('inv-abort', controller.signal, send)
    controller.abort()

    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    expect(send).not.toHaveBeenCalled()
  })

  it('reports a stale draft with the name until the draft is loaded again, and keeps the old version', async () => {
    trackInvoiceDraftVersion('inv-stale', 'v1')
    const { result } = renderHook(() => useInvoiceDraftConflict('inv-stale'))
    const stale = { status: 409, data: { code: 'INVOICE_DRAFT_VERSION_STALE', message: 'stale', params: { changedBy: 'Bernd B' } } }
    const next = vi.fn(async () => saved('v9'))

    await act(async () => {
      await expect(saveInvoiceDraftInOrder('inv-stale', undefined, () => Promise.reject(stale))).rejects.toBe(stale)
    })
    expect(result.current).toEqual({ changedBy: 'Bernd B' })
    await saveInvoiceDraftInOrder('inv-stale', undefined, next)
    expect(next).toHaveBeenCalledWith('v1')

    act(() => trackInvoiceDraftVersion('inv-stale', 'v5'))
    expect(result.current).toBeNull()
  })

  it('starts a loaded draft with its own queue, untouched by a save still running from before', async () => {
    trackInvoiceDraftVersion('inv-reload', 'v1')
    let finishOld: (invoice: Invoice) => void = () => undefined
    const old = saveInvoiceDraftInOrder('inv-reload', undefined, () => new Promise<Invoice>((resolve) => (finishOld = resolve)))
    await Promise.resolve()

    trackInvoiceDraftVersion('inv-reload', 'v5')
    const next = vi.fn(async () => saved('v6'))
    await saveInvoiceDraftInOrder('inv-reload', undefined, next)
    finishOld(saved('v2'))
    await old
    const after = vi.fn(async () => saved('v7'))
    await saveInvoiceDraftInOrder('inv-reload', undefined, after)

    expect(next).toHaveBeenCalledWith('v5')
    expect(after).toHaveBeenCalledWith('v6')
  })

  it('reports no conflict for other errors and sends no version for a draft that was never loaded', async () => {
    const { result } = renderHook(() => useInvoiceDraftConflict('inv-other'))
    const send = vi.fn(async () => Promise.reject(new Error('offline')))

    await expect(saveInvoiceDraftInOrder('inv-other', undefined, send)).rejects.toThrow('offline')

    expect(send).toHaveBeenCalledWith(undefined)
    expect(result.current).toBeNull()
  })
})
