import { STALE_PROPOSAL_TARGET_MESSAGE } from '../pending-action-executor/pending-action-executor.util.js';
import {
  ORDER_CANCELLED_MESSAGE,
  ORDER_INVOICED_MESSAGE,
  STOCK_PREP_LOCKED_MESSAGE,
} from '../workshop/workshop-order.helpers.js';
import { agentProposalReasonCode } from './agent-proposal-reason-code.js';

describe('agentProposalReasonCode (AUT-2323)', () => {
  it.each([
    [ORDER_INVOICED_MESSAGE, 'AGENT_PROPOSAL_ORDER_INVOICED'],
    [ORDER_CANCELLED_MESSAGE, 'AGENT_PROPOSAL_ORDER_CANCELLED'],
    [
      STOCK_PREP_LOCKED_MESSAGE,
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
