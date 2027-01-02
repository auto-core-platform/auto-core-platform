import { describe, expect, it } from 'vitest';
import {
  openNoticeContactFilter,
  openNoticeScope,
} from './vehicle-notice-open.query.js';

describe('openNoticeScope external_ref (AUT-1800)', () => {
  const tenantId = 'tenant-1';

  it.each([
    ['_', '\\_'],
    ['%', '\\%'],
    ['UIA_RC', 'UIA\\_RC'],
  ])('matches %s literally and keeps the tenant scope', (input, escaped) => {
    const where = openNoticeScope(tenantId, { external_ref: input }, {});

    expect(where.tenant_id).toBe(tenantId);
    expect(where.external_ref).toEqual({
      contains: escaped,
      mode: 'insensitive',
    });
  });
});

describe('openNoticeContactFilter (AUT-3676)', () => {
  const lateUtc = new Date('2026-12-09T23:30:00.000Z');

  it('asks for cases without any entry of the tenant', () => {
    expect(openNoticeContactFilter('NOT_CONTACTED', 't-1', lateUtc)).toEqual({
      follow_up_entries: { none: { tenant_id: 't-1' } },
    });
  });

  it('compares the resubmission day with the Vienna day, not the UTC day', () => {
    expect(openNoticeContactFilter('RESUBMISSION_DUE', 't-1', lateUtc)).toEqual(
      {
        follow_up_entries: {
          some: {
            tenant_id: 't-1',
            is_current: true,
            status: 'IN_PROGRESS',
            follow_up_on: { lte: new Date('2026-12-10T00:00:00.000Z') },
          },
        },
      },
    );
  });

  it('adds nothing without a filter', () => {
    expect(openNoticeContactFilter(undefined, 't-1', lateUtc)).toEqual({});
  });
});
