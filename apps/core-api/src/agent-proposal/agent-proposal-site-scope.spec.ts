import { describe, expect, it } from 'vitest';
import { isProposalInScope, type ProposalScope } from './agent-proposal-site-scope.js';

const scope = (over: Partial<ProposalScope> = {}): ProposalScope => ({
  siteIds: new Set(['site-a']),
  orderSites: new Map([['order-a', 'site-a']]),
  ownTraceIds: new Set(),
  ...over,
});

const proposal = (over: Record<string, unknown> = {}) =>
  ({
    trace_id: 'trace-1',
    action_type: 'workshop_order.propose_line',
    payload_json: { workshop_order_id: 'order-a' },
    preview_json: null,
    site_id: null,
    ...over,
  }) as Parameters<typeof isProposalInScope>[0];

describe('isProposalInScope (SALES)', () => {
  it('shows order proposals of the own sites', () => {
    expect(isProposalInScope(proposal(), scope())).toBe(true);
  });

  it('hides order proposals of other sites', () => {
    expect(
      isProposalInScope(
        proposal({ payload_json: { workshop_order_id: 'order-b' } }),
        scope(),
      ),
    ).toBe(false);
  });

  it('shows own submissions even outside the own sites', () => {
    expect(
      isProposalInScope(
        proposal({ payload_json: { workshop_order_id: 'order-b' } }),
        scope({ ownTraceIds: new Set(['trace-1']) }),
      ),
    ).toBe(true);
  });

  it('uses the simulation site of site-bound actions', () => {
    const base = {
      action_type: 'workshop_order.create',
      payload_json: {},
    };
    const preview = (siteId: string) => ({
      execution_context: { site_id: siteId },
    });
    expect(
      isProposalInScope(proposal({ ...base, preview_json: preview('site-a') }), scope()),
    ).toBe(true);
    expect(
      isProposalInScope(proposal({ ...base, preview_json: preview('site-b') }), scope()),
    ).toBe(false);
    expect(isProposalInScope(proposal(base), scope())).toBe(false);
  });

  it('shows tenant-wide actions without site binding', () => {
    expect(
      isProposalInScope(
        proposal({ action_type: 'customer.update', payload_json: {} }),
        scope(),
      ),
    ).toBe(true);
  });
});
