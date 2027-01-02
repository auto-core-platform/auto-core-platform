import { describe, expect, it } from 'vitest';
import { WorkshopEstimateStatus } from '@prisma/client';
import {
  buildEstimateStatesWhere,
  deriveEstimateState,
  orderEstimateState,
  parseEstimateStates,
  ESTIMATE_STATES_PATTERN,
  type WorkshopOrderEstimateState,
} from './workshop-order-estimate-state.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const PAST = new Date('2026-05-01T00:00:00.000Z');
const FUTURE = new Date('2026-07-01T00:00:00.000Z');

function version(
  status: WorkshopEstimateStatus,
  extra: { valid_until?: Date | null; open?: boolean[] } = {},
) {
  return {
    status,
    valid_until: extra.valid_until ?? null,
    overruns: (extra.open ?? []).map((is_open) => ({ is_open })),
  };
}

describe('deriveEstimateState', () => {
  it.each<[string, ReturnType<typeof version>, WorkshopOrderEstimateState]>([
    ['DRAFT', version('DRAFT'), 'DRAFT'],
    ['SENT in time', version('SENT', { valid_until: FUTURE }), 'PENDING'],
    [
      'SENT past valid_until',
      version('SENT', { valid_until: PAST }),
      'EXPIRED',
    ],
    ['APPROVED', version('APPROVED'), 'APPROVED'],
    ['DECLINED', version('DECLINED'), 'DECLINED'],
    ['EXPIRED', version('EXPIRED'), 'EXPIRED'],
  ])('maps %s', (_name, input, expected) => {
    expect(deriveEstimateState(input, NOW)).toBe(expected);
  });

  it('reports an approved version with an open overrun as DEVIATES', () => {
    expect(
      deriveEstimateState(version('APPROVED', { open: [true] }), NOW),
    ).toBe('DEVIATES');
  });

  it('is APPROVED again once the overrun is resolved (total back in range)', () => {
    expect(
      deriveEstimateState(version('APPROVED', { open: [false] }), NOW),
    ).toBe('APPROVED');
  });

  it('is DEVIATES again when the total moved after the customer agreed (marker re-opened)', () => {
    expect(
      deriveEstimateState(version('APPROVED', { open: [false, true] }), NOW),
    ).toBe('DEVIATES');
  });

  it('returns null without a version or for a superseded one', () => {
    expect(deriveEstimateState(undefined, NOW)).toBeNull();
    expect(deriveEstimateState(version('SUPERSEDED'), NOW)).toBeNull();
    expect(orderEstimateState({}, NOW)).toBeNull();
  });
});

describe('buildEstimateStatesWhere', () => {
  const scope = { tenantId: 't-1', siteId: 's-1' };

  it('filters inside the list query on the newest version, scoped by tenant and site', () => {
    expect(
      buildEstimateStatesWhere(scope, ['APPROVED', 'DEVIATES'], NOW),
    ).toEqual({
      estimates: {
        some: {
          tenant_id: 't-1',
          site_id: 's-1',
          versions: {
            some: {
              tenant_id: 't-1',
              is_latest: true,
              OR: [
                {
                  status: 'APPROVED',
                  overruns: { none: { is_open: true } },
                },
                {
                  status: 'APPROVED',
                  overruns: { some: { is_open: true } },
                },
              ],
            },
          },
        },
      },
    });
  });

  it('treats a SENT version past valid_until as expired, not pending', () => {
    const pending = JSON.stringify(
      buildEstimateStatesWhere(scope, ['PENDING'], NOW),
    );
    const expired = JSON.stringify(
      buildEstimateStatesWhere(scope, ['EXPIRED'], NOW),
    );
    expect(pending).toContain('"valid_until":{"gte"');
    expect(expired).toContain('"valid_until":{"lt"');
  });
});

describe('parseEstimateStates', () => {
  it('is off without a value and splits a comma list', () => {
    expect(parseEstimateStates(undefined)).toBeUndefined();
    expect(parseEstimateStates('PENDING,DEVIATES')).toEqual([
      'PENDING',
      'DEVIATES',
    ]);
  });

  it('rejects unknown states in the query pattern', () => {
    expect(ESTIMATE_STATES_PATTERN.test('PENDING,APPROVED')).toBe(true);
    expect(ESTIMATE_STATES_PATTERN.test('PENDING,BOGUS')).toBe(false);
  });
});
