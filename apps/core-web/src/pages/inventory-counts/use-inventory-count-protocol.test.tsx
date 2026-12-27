import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInventoryCountProtocol } from './use-inventory-count-protocol'

const api = vi.hoisted(() => ({ fetch: vi.fn() }))
const toastError = vi.hoisted(() => vi.fn())
const exported = vi.hoisted(() => vi.fn())

vi.mock('@/api/inventory-counts', () => ({ fetchInventoryCountProtocol: api.fetch }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('./inventory-count-export', () => ({ exportInventoryProtocol: exported }))

const protocol = { countNumber: 'IV-2026-0001' }

describe('useInventoryCountProtocol (AUT-3164)', () => {
  const print = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('print', print)
    api.fetch.mockResolvedValue(protocol)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('loads the protocol fresh and exports it', async () => {
    const { result } = renderHook(() => useInventoryCountProtocol('c1'))

    act(() => result.current.exportCsv())

    await waitFor(() => expect(exported).toHaveBeenCalledWith(protocol, expect.any(Function)))
    expect(api.fetch).toHaveBeenCalledWith('c1')
  })

  it('renders the sheet for printing and drops it afterwards', async () => {
    const { result } = renderHook(() => useInventoryCountProtocol('c1'))

    act(() => result.current.printProtocol())
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    expect(result.current.sheet).toEqual(protocol)

    act(() => {
      window.dispatchEvent(new Event('afterprint'))
    })
    expect(result.current.sheet).toBeNull()
  })

  it('prints the count sheet without a protocol left over', async () => {
    const { result } = renderHook(() => useInventoryCountProtocol('c1'))
    act(() => result.current.printProtocol())
    await waitFor(() => expect(result.current.sheet).not.toBeNull())

    act(() => result.current.printCountSheet())

    expect(result.current.sheet).toBeNull()
    expect(print).toHaveBeenCalledTimes(2)
  })

  it('shows the error and prints nothing when loading fails', async () => {
    api.fetch.mockRejectedValue(new Error('Protokoll konnte nicht geladen werden.'))
    const { result } = renderHook(() => useInventoryCountProtocol('c1'))

    act(() => result.current.printProtocol())

    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(print).not.toHaveBeenCalled()
    expect(result.current.sheet).toBeNull()
  })
})
