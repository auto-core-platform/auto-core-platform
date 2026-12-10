import {
  EstimateCustomerReaction,
  WorkshopEstimateStatus,
} from '@prisma/client';
import {
  deriveEstimateState,
  findOrderIdsByEstimateStates,
  orderEstimateState,
  parseEstimateStates,
  ESTIMATE_STATES_PATTERN,
} from './workshop-order-estimate-state.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const PAST = new Date('2026-05-01T00:00:00.000Z');
const FUTURE = new Date('2026-07-01T00:00:00.000Z');

function version(
  status: WorkshopEstimateStatus,
  extra: {
    valid_until?: Date | null;
    reactions?: Array<EstimateCustomerReaction | null>;
  } = {},
) {
  return {
    status,
    valid_until: extra.valid_until ?? null,
    overruns: (extra.reactions ?? []).map((customer_reaction) => ({
      customer_reaction,
    })),
  };
}

describe('deriveEstimateState', () => {
  it('maps the newest version status to the KVA state', () => {
    expect(deriveEstimateState(version('DRAFT'), NOW)).toBe('DRAFT');
    expect(
      deriveEstimateState(version('SENT', { valid_until: FUTURE }), NOW),
    ).toBe('PENDING');
    expect(deriveEstimateState(version('APPROVED'), NOW)).toBe('APPROVED');
    expect(deriveEstimateState(version('DECLINED'), NOW)).toBe('DECLINED');
    expect(deriveEstimateState(version('EXPIRED'), NOW)).toBe('EXPIRED');
  });

  it('reports a SENT version past valid_until as EXPIRED', () => {
    expect(
      deriveEstimateState(version('SENT', { valid_until: PAST }), NOW),
    ).toBe('EXPIRED');
  });

  it('reports an approved version with an open overrun as DEVIATES', () => {
    expect(
      deriveEstimateState(version('APPROVED', { reactions: [null] }), NOW),
    ).toBe('DEVIATES');
    expect(
      deriveEstimateState(
        version('APPROVED', {
          reactions: [EstimateCustomerReaction.QUESTIONED],
        }),
        NOW,
      ),
    ).toBe('DEVIATES');
  });

  it('keeps APPROVED once the customer agreed to the overrun', () => {
    expect(
      deriveEstimateState(
        version('APPROVED', { reactions: [EstimateCustomerReaction.AGREED] }),
        NOW,
      ),
    ).toBe('APPROVED');
  });

  it('returns null without a version or for a superseded one', () => {
    expect(deriveEstimateState(undefined, NOW)).toBeNull();
    expect(deriveEstimateState(version('SUPERSEDED'), NOW)).toBeNull();
    expect(orderEstimateState({}, NOW)).toBeNull();
  });
});

describe('findOrderIdsByEstimateState', () => {
  it('scopes by tenant and site and keeps only orders whose newest version matches', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        workshop_order_id: 'o-approved',
        versions: [version('APPROVED')],
      },
      {
        workshop_order_id: 'o-deviates',
        versions: [version('APPROVED', { reactions: [null] })],
      },
    ]);
    const ids = await findOrderIdsByEstimateStates(
      { workshopEstimate: { findMany } },
      { tenantId: 't-1', siteId: 's-1' },
      ['APPROVED'],
      NOW,
    );
    expect(ids).toEqual(['o-approved']);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't-1',
      site_id: 's-1',
    });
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
