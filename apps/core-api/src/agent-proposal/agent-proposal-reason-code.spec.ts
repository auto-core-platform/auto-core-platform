import { STALE_PROPOSAL_TARGET_MESSAGE } from '../pending-action-executor/pending-action-executor.util.js';
import { agentProposalReasonCode } from './agent-proposal-reason-code.js';

describe('agentProposalReasonCode (AUT-2323)', () => {
  it.each([
    ['Workshop order is already invoiced', 'AGENT_PROPOSAL_ORDER_INVOICED'],
    ['Workshop order is cancelled', 'AGENT_PROPOSAL_ORDER_CANCELLED'],
    [
      'Completed stock-prep orders cannot be edited',
      'AGENT_PROPOSAL_ORDER_LOCKED',
    ],
    [STALE_PROPOSAL_TARGET_MESSAGE, 'AGENT_PROPOSAL_TARGET_CHANGED'],
  ])('maps "%s" to %s', (message, code) => {
    expect(agentProposalReasonCode(message)).toBe(code);
  });

  it('returns null for unknown or missing reasons', () => {
    expect(agentProposalReasonCode('Something else')).toBeNull();
    expect(agentProposalReasonCode(null)).toBeNull();
  });
});
