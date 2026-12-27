import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { resolveTabletVisibility, useTabletColumnVisibility } from './use-tablet-column-visibility'

type Row = { sku: string }
const columns: LegacyColumnDef<Row>[] = [
  { accessorKey: 'sku', meta: {} },
  { accessorKey: 'status', meta: { hideOnTablet: true } },
]

function mockTablet(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  )
}

afterEach(() => vi.restoreAllMocks())

describe('resolveTabletVisibility', () => {
  it('turns tablet columns off unless the user showed them, and never turns a hidden one on', () => {
    expect(resolveTabletVisibility({ sku: true, status: true }, ['status'], new Set())).toEqual({ sku: true, status: false })
    expect(resolveTabletVisibility({ sku: true, status: true }, ['status'], new Set(['status']))).toEqual({ sku: true, status: true })
    expect(resolveTabletVisibility({ sku: true, status: false }, ['status'], new Set(['status']))).toEqual({ sku: true, status: false })
  })
})

describe('useTabletColumnVisibility', () => {
  it('leaves the stored layout alone outside tablets', () => {
    mockTablet(false)
    const base = { sku: true, status: true }
    const { result } = renderHook(() => useTabletColumnVisibility(columns, base, vi.fn()))

    expect(result.current.columnVisibility).toBe(base)
  })

  it('hides a derived column (id + accessorFn) on tablets too', () => {
    mockTablet(true)
    const derived: LegacyColumnDef<Row>[] = [
      { accessorKey: 'sku', meta: {} },
      { id: 'on_order', accessorFn: () => '', meta: { hideOnTablet: true } },
    ]
    const { result } = renderHook(() => useTabletColumnVisibility(derived, { sku: true, on_order: true }, vi.fn()))

    expect(result.current.columnVisibility.on_order).toBe(false)
  })

  it('shows a tablet column on demand without changing the stored layout', () => {
    mockTablet(true)
    const base = { sku: true, status: true }
    const setBase = vi.fn()
    const { result } = renderHook(() => useTabletColumnVisibility(columns, base, setBase))
    expect(result.current.columnVisibility.status).toBe(false)

    act(() => result.current.setColumnVisibility((previous) => ({ ...previous, status: true })))

    expect(result.current.columnVisibility.status).toBe(true)
    const stored = (setBase.mock.calls[0][0] as (previous: Record<string, boolean>) => Record<string, boolean>)(base)
    expect(stored).toEqual({ sku: true, status: true })
  })

  it('turns a tablet column back off locally', () => {
    mockTablet(true)
    const base = { sku: true, status: true }
    const { result } = renderHook(() => useTabletColumnVisibility(columns, base, vi.fn()))
    act(() => result.current.setColumnVisibility((previous) => ({ ...previous, status: true })))
    act(() => result.current.setColumnVisibility((previous) => ({ ...previous, status: false })))

    expect(result.current.columnVisibility.status).toBe(false)
  })

  it('makes a column that ?cols= hides visible in the stored layout too', () => {
    mockTablet(true)
    const base = { sku: true, status: false }
    const setBase = vi.fn()
    const { result } = renderHook(() => useTabletColumnVisibility(columns, base, setBase))

    act(() => result.current.setColumnVisibility((previous) => ({ ...previous, status: true })))

    const stored = (setBase.mock.calls[0][0] as (previous: Record<string, boolean>) => Record<string, boolean>)(base)
    expect(stored.status).toBe(true)
  })

  it('goes back to the tablet default on reset and drops the column from the stored layout', () => {
    mockTablet(true)
    const base = { sku: true, status: false }
    const setBase = vi.fn()
    const { result, rerender } = renderHook(({ stored }) => useTabletColumnVisibility(columns, stored, setBase), {
      initialProps: { stored: base },
    })
    act(() => result.current.setColumnVisibility((previous) => ({ ...previous, status: true })))
    rerender({ stored: { sku: true, status: true } })
    expect(result.current.columnVisibility.status).toBe(true)

    act(() => result.current.setColumnVisibility({}))
    rerender({ stored: { sku: true, status: true } })

    expect(result.current.columnVisibility.status).toBe(false)
    const stored = (setBase.mock.calls.at(-1)![0] as (previous: Record<string, boolean>) => Record<string, boolean>)(base)
    expect(stored).toEqual({})
  })
})

describe('display columns', () => {
  it('turns a column without an accessor off on a tablet too (AUT-3600)', () => {
    mockTablet(true)
    const display: LegacyColumnDef<Row>[] = [{ id: 'icon', meta: { hideOnTablet: true } }]
    const { result } = renderHook(() => useTabletColumnVisibility(display, {}, vi.fn()))
    expect(result.current.columnVisibility).toEqual({ icon: false })
  })
})
