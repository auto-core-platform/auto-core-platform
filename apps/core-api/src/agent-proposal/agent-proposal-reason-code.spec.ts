import { CUSTOMER_EMAIL_TAKEN_MESSAGE } from '../customer/customer-email-taken.js';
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
    [STOCK_PREP_LOCKED_MESSAGE, 'AGENT_PROPOSAL_ORDER_LOCKED'],
    [STALE_PROPOSAL_TARGET_MESSAGE, 'AGENT_PROPOSAL_TARGET_CHANGED'],
  ])('maps "%s" to %s', (message, code) => {
    expect(agentProposalReasonCode(message)).toBe(code);
  });

  // Each text is what the failing write stores as `reason` (AUT-2793).
  it.each([
    [
      'CUSTOMER_STALE_PROPOSAL: the customer data changed since this proposal was created. Reload the customer and propose the change again.',
      'AGENT_PROPOSAL_CUSTOMER_CHANGED',
    ],
    [
      'VEHICLE_STALE_PROPOSAL: the vehicle data changed since this proposal was created. Reload the vehicle and propose the change again.',
      'AGENT_PROPOSAL_DATA_CHANGED',
    ],
    [
      'Import row changed since the suggestion was made',
      'AGENT_PROPOSAL_DATA_CHANGED',
    ],
    [CUSTOMER_EMAIL_TAKEN_MESSAGE, 'AGENT_PROPOSAL_EMAIL_TAKEN'],
    [
      'DUPLICATE_CUSTOMER: another customer already uses this e-mail address or UID (customer_id c-1). The customer data was not changed.',
      'AGENT_PROPOSAL_EMAIL_TAKEN',
    ],
    [
      '\nInvalid `prisma.customer.update()` invocation:\n\nUnique constraint failed on the fields: (`tenant_id`,`email`)',
      'AGENT_PROPOSAL_EMAIL_TAKEN',
    ],
    [
      'DUPLICATE_VEHICLE: a vehicle with the same VIN already exists (vehicle_id v-1). Propose an update instead.',
      'AGENT_PROPOSAL_VEHICLE_EXISTS',
    ],
    [
      'Unsupported action type for automatic execution: discount.grant',
      'AGENT_PROPOSAL_ACTION_UNAVAILABLE',
    ],
    ['Missing executor factory for x.y', 'AGENT_PROPOSAL_ACTION_UNAVAILABLE'],
    ['The action payload is invalid', 'AGENT_PROPOSAL_PAYLOAD_INVALID'],
    ['Invalid proposed line item payload', 'AGENT_PROPOSAL_PAYLOAD_INVALID'],
    [
      'customer.update payload requires customer_id',
      'AGENT_PROPOSAL_PAYLOAD_INVALID',
    ],
    ['Action payload site must be a string', 'AGENT_PROPOSAL_PAYLOAD_INVALID'],
  ])('maps "%s" to %s', (message, code) => {
    expect(agentProposalReasonCode(message)).toBe(code);
  });

  it('returns null for unknown or missing reasons', () => {
    expect(agentProposalReasonCode('Something else')).toBeNull();
    expect(agentProposalReasonCode(null)).toBeNull();
  });
});
