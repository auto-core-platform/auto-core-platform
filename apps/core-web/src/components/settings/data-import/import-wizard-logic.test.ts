// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { ImportJob } from '@/api/imports'
import {
  canApplyImport,
  isDryRunExpired,
  isJobRowsPurged,
  importRowQueryFromFilter,
  isDryRunStale,
  DEFAULT_IMPORT_OPTIONS,
} from './import-wizard-logic'

function mockJob(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 'job-1',
    entity_type: 'CUSTOMER',
    source_system: 'incadea',
    file_name: 'customers.csv',
    file_sha256: 'abc',
    status: 'DRY_RUN_DONE',
    mapping: { external_id: 'Kunden-Nr' },
    options: {},
    totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 },
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    applied_at: null,
    stalled: false,
    recovery_hint: null,
    ...overrides,
  }
}

describe('import wizard logic', () => {
  it('detects stale dry-run when mapping changes', () => {
    const job = mockJob()
    expect(
      isDryRunStale({
        dryRunJob: job,
        mapping: { external_id: 'Kunden-Nr' },
        options: {
          update_existing: false,
          fill_empty_only: false,
          allow_missing_vin: false,
          invalid_vat_as_error: false,
        },
        fileFingerprint: 'abc',
      }),
    ).toBe(false)

    expect(
      isDryRunStale({
        dryRunJob: job,
        mapping: { external_id: 'Other' },
        options: {
          update_existing: false,
          fill_empty_only: false,
          allow_missing_vin: false,
          invalid_vat_as_error: false,
        },
        fileFingerprint: 'abc',
      }),
    ).toBe(true)
  })

  const openItemTotals = { rows: 3, create: 2, update: 0, skip: 0, error: 1 }
  const openItemBase = { dryRunStale: false, errorThreshold: 5, isApplying: false }

  it.each([
    ['an open-item dry run with an error row', 'LEGACY_OPEN_ITEM', 'DRY_RUN_DONE', openItemTotals, false],
    ['a customer dry run with an error row below the threshold', 'CUSTOMER', 'DRY_RUN_DONE', openItemTotals, true],
    [
      'an open-item dry run without error rows',
      'LEGACY_OPEN_ITEM',
      'DRY_RUN_DONE',
      { ...openItemTotals, error: 0 },
      true,
    ],
    ['a failed open-item job whose error rows may be technical (retryable)', 'LEGACY_OPEN_ITEM', 'FAILED', openItemTotals, true],
  ] as const)('WHEN %s THEN apply enabled is %s', (_name, entityType, status, totals, expected) => {
    expect(
      canApplyImport({
        ...openItemBase,
        dryRunJob: mockJob({ entity_type: entityType, status, totals }),
      }),
    ).toBe(expected)
  })

  it('blocks apply when errors exceed threshold or dry-run is stale', () => {
    const job = mockJob({ totals: { rows: 1, create: 0, update: 0, skip: 0, error: 2 } })

    expect(
      canApplyImport({
        dryRunJob: job,
        dryRunStale: false,
        errorThreshold: 0,
        isApplying: false,
      }),
    ).toBe(false)

    expect(
      canApplyImport({
        dryRunJob: job,
        dryRunStale: false,
        errorThreshold: 2,
        isApplying: false,
      }),
    ).toBe(true)

    expect(
      canApplyImport({
        dryRunJob: job,
        dryRunStale: true,
        errorThreshold: 10,
        isApplying: false,
      }),
    ).toBe(false)

    expect(
      canApplyImport({
        dryRunJob: mockJob({
          status: 'APPLIED',
          options: { technical_error_rows: 2 },
        }),
        dryRunStale: false,
        errorThreshold: 0,
        isApplying: false,
      }),
    ).toBe(true)

    expect(
      canApplyImport({
        dryRunJob: mockJob({
          status: 'APPLIED',
          options: { technical_error_rows: 0 },
          totals: { rows: 2, create: 1, update: 0, skip: 0, error: 1 },
        }),
        dryRunStale: false,
        errorThreshold: 10,
        isApplying: false,
      }),
    ).toBe(false)

    expect(
      canApplyImport({
        dryRunJob: mockJob({
          status: 'APPLYING',
          stalled: true,
          totals: { rows: 2, create: 1, update: 0, skip: 0, error: 12 },
        }),
        dryRunStale: true,
        errorThreshold: 0,
        isApplying: false,
      }),
    ).toBe(true)
  })

  it('allows retrying a failed apply even when the dry run looks stale', () => {
    expect(
      canApplyImport({
        dryRunJob: mockJob({ status: 'FAILED' }),
        dryRunStale: true,
        errorThreshold: 0,
        isApplying: false,
      }),
    ).toBe(true)

    expect(
      canApplyImport({
        dryRunJob: mockJob({ status: 'FAILED' }),
        dryRunStale: false,
        errorThreshold: 0,
        isApplying: true,
      }),
    ).toBe(false)
  })

  it('detects expired dry-run jobs and blocks apply', () => {
    const expiredJob = mockJob({
      status: 'CANCELLED',
      options: { cancel_reason: 'expired' },
    })
    const userCancelledJob = mockJob({
      status: 'CANCELLED',
      options: {},
    })

    expect(isDryRunExpired(expiredJob)).toBe(true)
    expect(isDryRunExpired(userCancelledJob)).toBe(false)
    expect(isDryRunExpired(mockJob({ status: 'DRY_RUN_DONE' }))).toBe(false)
    expect(isDryRunExpired(null)).toBe(false)

    expect(
      canApplyImport({
        dryRunJob: expiredJob,
        dryRunStale: false,
        errorThreshold: 10,
        isApplying: false,
      }),
    ).toBe(false)
  })

  it('detects purged jobs and distinguishes from expired dry-run jobs', () => {
    const purgedFailedJob = mockJob({
      status: 'FAILED',
      options: { rows_purged: true },
    })

    expect(isJobRowsPurged(purgedFailedJob)).toBe(true)
    expect(isDryRunExpired(purgedFailedJob)).toBe(false)
    expect(isJobRowsPurged(mockJob({ status: 'DRY_RUN_DONE' }))).toBe(false)
    expect(isJobRowsPurged(null)).toBe(false)

    expect(
      canApplyImport({
        dryRunJob: purgedFailedJob,
        dryRunStale: false,
        errorThreshold: 10,
        isApplying: false,
      }),
    ).toBe(false)
  })

  it('maps row filter to server query params', () => {
    expect(importRowQueryFromFilter('ALL')).toEqual({ hasErrors: false })
    expect(importRowQueryFromFilter('ERROR')).toEqual({ hasErrors: true })
    expect(importRowQueryFromFilter('CREATE')).toEqual({ action: 'CREATE', hasErrors: false })
    expect(importRowQueryFromFilter('UPDATE')).toEqual({ action: 'UPDATE', hasErrors: false })
    expect(importRowQueryFromFilter('SKIP')).toEqual({ action: 'SKIP', hasErrors: false })
  })
})

describe('isDryRunStale part price option (AUT-4367)', () => {
  it('WHEN "also use as the part\'s price" differs from the dry run THEN the dry run is stale', () => {
    expect(
      isDryRunStale({
        dryRunJob: mockJob(),
        mapping: { external_id: 'Kunden-Nr' },
        options: { ...DEFAULT_IMPORT_OPTIONS, use_as_part_price: true },
        fileFingerprint: 'abc',
      }),
    ).toBe(true)
  })
})
