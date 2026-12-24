import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, act } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { importKeys } from '@/api/imports'
import { fetchWithAuth } from '@/api/client'

import { useImportApply } from './use-import-apply'

vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

const stalledJob = {
  id: 'job-stalled',
  status: 'APPLYING',
  stalled: true,
  recovery_hint: null,
  entity_type: 'CUSTOMER',
  source_system: 'legacy',
  file_name: 'parties.csv',
  file_sha256: 'abc',
  mapping: {},
  options: {},
  totals: { rows: 2, create: 2, update: 0, skip: 0, error: 12 },
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  applied_at: null,
} as ImportJob

const failedSupplierJob = {
  id: 'job-supplier-failed',
  status: 'FAILED',
  stalled: false,
  recovery_hint: null,
  entity_type: 'SUPPLIER_PRICE_LIST',
  source_system: 'synthetic_erp',
  file_name: 'synthetic.csv',
  file_sha256: 'hash-b',
  mapping: { external_id: 'B-Id' },
  options: {},
  totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  applied_at: null,
} as ImportJob

function wrapper(client: QueryClient) {
  return function Wrap({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

describe('useImportApply stalled resume', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('posts apply for a stalled job and keeps polling when apply is accepted', async () => {
    const onApplied = vi.fn()
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      status: 202,
      json: async () => ({ ...stalledJob, stalled: false, status: 'APPLYING' }),
    } as Response)
    const client = new QueryClient()
    const { result } = renderHook(
      () =>
        useImportApply({
          entityType: 'CUSTOMER',
          dryRunJob: stalledJob,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: true,
          acceptAllPriceJumps: false,
          acceptedRowNumbers: [],
          onApplied,
        }),
      { wrapper: wrapper(client) },
    )
    expect(result.current.applyEnabled).toBe(true)
    await act(async () => {
      await result.current.handleApply()
    })
    expect(fetchWithAuth).toHaveBeenCalledWith(
      '/api/imports/job-stalled/apply',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(onApplied).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'job-stalled', status: 'APPLYING' }),
    )
    expect(client.getQueryData(importKeys.job('job-stalled'))).toMatchObject({
      status: 'APPLYING',
      stalled: false,
    })
  })

  it('retries a failed supplier job without carrying price approvals from another job', async () => {
    const onApplied = vi.fn()
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ...failedSupplierJob, status: 'APPLIED' }),
    } as Response)
    const client = new QueryClient()
    const { result } = renderHook(
      () =>
        useImportApply({
          entityType: 'SUPPLIER_PRICE_LIST',
          dryRunJob: failedSupplierJob,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: true,
          acceptAllPriceJumps: false,
          acceptedRowNumbers: [],
          onApplied,
        }),
      { wrapper: wrapper(client) },
    )
    expect(result.current.applyEnabled).toBe(true)
    await act(async () => {
      await result.current.handleApply()
    })
    expect(fetchWithAuth).toHaveBeenCalledWith(
      '/api/imports/job-supplier-failed/apply',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ accept_all_price_jumps: false }),
      }),
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('keeps apply disabled when the job source is no longer configured', async () => {
    const onApplied = vi.fn()
    const client = new QueryClient()
    const { result } = renderHook(
      () =>
        useImportApply({
          entityType: 'CUSTOMER',
          dryRunJob: stalledJob,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: false,
          acceptAllPriceJumps: false,
          acceptedRowNumbers: [],
          onApplied,
        }),
      { wrapper: wrapper(client) },
    )

    expect(result.current.applyEnabled).toBe(false)
    await act(async () => {
      await result.current.handleApply()
    })

    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()
  })
})

describe('useImportApply older snapshot confirmation', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  const openItemJob = {
    ...stalledJob,
    id: 'job-open-items',
    status: 'DRY_RUN_DONE',
    stalled: false,
    entity_type: 'LEGACY_OPEN_ITEM',
    totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
  } as unknown as ImportJob

  it('asks for the confirmation on the server code and then sends accept_older_snapshot', async () => {
    const onApplied = vi.fn()
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ code: 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ...openItemJob, status: 'APPLIED' }),
      } as Response)
    const { result } = renderHook(
      () =>
        useImportApply({
          entityType: 'CUSTOMER',
          dryRunJob: openItemJob,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: true,
          acceptAllPriceJumps: false,
          acceptedRowNumbers: [],
          onApplied,
        }),
      { wrapper: wrapper(new QueryClient()) },
    )
    await act(async () => {
      await result.current.handleApply()
    })
    expect(result.current.olderSnapshotRequired).toBe(true)
    expect(toast.error).not.toHaveBeenCalled()
    expect(onApplied).not.toHaveBeenCalled()

    act(() => result.current.setOlderSnapshotAccepted(true))
    await act(async () => {
      await result.current.handleApply()
    })
    const [, init] = vi.mocked(fetchWithAuth).mock.calls[1]
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      accept_older_snapshot: true,
    })
    expect(onApplied).toHaveBeenCalledWith(expect.objectContaining({ status: 'APPLIED' }))
  })

  it('asks again for the next job and keeps the price-jump options of a supplier job', async () => {
    const olderRefusal = {
      ok: false,
      status: 400,
      json: async () => ({ code: 'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION' }),
    } as Response
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(olderRefusal)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ...openItemJob, status: 'APPLIED' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ...failedSupplierJob, status: 'APPLIED' }),
      } as Response)
    const { result, rerender } = renderHook(
      ({ job, entityType }: { job: ImportJob; entityType: 'CUSTOMER' | 'SUPPLIER_PRICE_LIST' }) =>
        useImportApply({
          entityType,
          dryRunJob: job,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: true,
          acceptAllPriceJumps: true,
          acceptedRowNumbers: [],
          onApplied: vi.fn(),
        }),
      {
        wrapper: wrapper(new QueryClient()),
        initialProps: { job: openItemJob, entityType: 'CUSTOMER' as const },
      },
    )
    await act(async () => {
      await result.current.handleApply()
    })
    act(() => result.current.setOlderSnapshotAccepted(true))
    await act(async () => {
      await result.current.handleApply()
    })
    expect(result.current.olderSnapshotRequired).toBe(false)
    expect(result.current.olderSnapshotAccepted).toBe(false)

    rerender({
      job: { ...failedSupplierJob, status: 'DRY_RUN_DONE' } as ImportJob,
      entityType: 'SUPPLIER_PRICE_LIST' as never,
    })
    expect(result.current.olderSnapshotAccepted).toBe(false)
    await act(async () => {
      await result.current.handleApply()
    })
    const [, init] = vi.mocked(fetchWithAuth).mock.calls[2]
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      accept_all_price_jumps: true,
    })
  })
})

describe('useImportApply snapshot replacement confirmation', () => {
  const job = (large_drop: boolean) =>
    ({
      ...stalledJob,
      id: 'job-replace',
      status: 'DRY_RUN_DONE',
      stalled: false,
      entity_type: 'LEGACY_OPEN_ITEM',
      totals: {
        rows: 1,
        create: 1,
        update: 0,
        skip: 0,
        error: 0,
        open_items_comparison: { current_count: 3, large_drop, source_changed: false },
      },
    }) as unknown as ImportJob

  const response = (status: number, body: unknown) =>
    ({ ok: status < 400, status, json: async () => body }) as Response

  function apply(dryRunJob: ImportJob) {
    return renderHook(
      () =>
        useImportApply({
          entityType: 'CUSTOMER',
          dryRunJob,
          dryRunStale: false,
          errorThreshold: 0,
          sourceIsCurrent: true,
          acceptAllPriceJumps: false,
          acceptedRowNumbers: [],
          onApplied: vi.fn(),
        }),
      { wrapper: wrapper(new QueryClient()) },
    )
  }

  const sentBody = (call: number) => {
    const init = vi.mocked(fetchWithAuth).mock.calls[call][1] as RequestInit | undefined
    return init?.body ? JSON.parse(String(init.body)) : undefined
  }

  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(toast.error).mockReset()
  })

  it('asks from the dry run and sends accept_snapshot_replacement once confirmed', async () => {
    const dryRun = job(true)
    vi.mocked(fetchWithAuth).mockResolvedValue(response(200, { ...dryRun, status: 'APPLIED' }))
    const { result } = apply(dryRun)
    expect(result.current.snapshotReplacementRequired).toBe(true)
    act(() => result.current.setSnapshotReplacementAccepted(true))
    await act(async () => {
      await result.current.handleApply()
    })
    expect(sentBody(0)).toEqual({ accept_snapshot_replacement: true })
  })

  it('asks when the server refuses a dry run that did not', async () => {
    const dryRun = job(false)
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(
        response(400, { code: 'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION' }),
      )
      .mockResolvedValueOnce(response(200, { ...dryRun, status: 'APPLIED' }))
    const { result } = apply(dryRun)
    expect(result.current.snapshotReplacementRequired).toBe(false)
    await act(async () => {
      await result.current.handleApply()
    })
    expect(result.current.snapshotReplacementRequired).toBe(true)
    expect(toast.error).not.toHaveBeenCalled()
    act(() => result.current.setSnapshotReplacementAccepted(true))
    await act(async () => {
      await result.current.handleApply()
    })
    expect(sentBody(1)).toEqual({ accept_snapshot_replacement: true })
  })
})
