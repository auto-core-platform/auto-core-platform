import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage } from '@/lib/i18n'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import {
  assertBlobMatchesSha256,
  computeBlobSha256Hex,
  usePreviewAccountingExport,
} from './useAccountingExports'

vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(),
}))

const CLOSED_PERIOD_BODY = {
  code: 'EXPORT_PERIOD_NOT_CLOSED',
  message: 'Export period is not closed.',
}

async function rejectClosedPeriodPreview(): Promise<unknown> {
  vi.mocked(fetchWithAuth).mockResolvedValue({
    ok: false,
    status: 422,
    json: async () => CLOSED_PERIOD_BODY,
  } as Response)
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const { result } = renderHook(() => usePreviewAccountingExport(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  })
  try {
    await result.current.mutateAsync({
      legalEntityId: '00000000-0000-4000-8000-000000000001',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-15',
    })
  } catch (error: unknown) {
    return error
  }
  throw new Error('preview should reject a closed-period 422')
}

describe('computeBlobSha256Hex', () => {
  it('matches known SHA-256 for empty content', async () => {
    const blob = new Blob([''], { type: 'text/plain' })
    await expect(computeBlobSha256Hex(blob)).resolves.toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })

  it('hashes CSV bytes deterministically', async () => {
    const blob = new Blob(['EXTF;700;21;Buchungsstapel'], { type: 'text/csv' })
    const hash = await computeBlobSha256Hex(blob)
    expect(hash).toHaveLength(64)
    expect(hash).toMatch(/^[a-f0-9]+$/)
  })
})

describe('preview error codes', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
  })

  it('shows the German text for EXPORT_PERIOD_NOT_CLOSED', async () => {
    await changeUiLanguage('de')
    const error = await rejectClosedPeriodPreview()
    expect(getErrorMessage(error, 'Vorschau fehlgeschlagen')).toBe(
      'Der Exportzeitraum ist nicht abgeschlossen.',
    )
  })

  it('shows the English text for EXPORT_PERIOD_NOT_CLOSED', async () => {
    await changeUiLanguage('en')
    const error = await rejectClosedPeriodPreview()
    expect(getErrorMessage(error, 'Preview failed')).toBe(
      'Export period is not closed.',
    )
  })
})

describe('assertBlobMatchesSha256', () => {
  it('accepts matching expected and header hashes case-insensitively', () => {
    expect(() =>
      assertBlobMatchesSha256(
        'AbC123',
        'abc123',
        null,
      ),
    ).not.toThrow()
  })

  it('rejects mismatched bytes', () => {
    try {
      assertBlobMatchesSha256('deadbeef', 'cafebabe', null)
      expect.fail('expected checksum mismatch')
    } catch (error: unknown) {
      expect(getErrorStatus(error)).toBe(422)
    }
  })

  it('rejects when no reference checksum is available', () => {
    try {
      assertBlobMatchesSha256('deadbeef', null, null)
      expect.fail('expected missing checksum failure')
    } catch (error: unknown) {
      expect(getErrorStatus(error)).toBe(422)
    }
  })
})
