import { describe, expect, it } from 'vitest';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';

const driver = { id: 'driver' };
const payer = { id: 'leasing' };
const contact = { id: 'fleet-contact' };
const order = {
  customer: driver,
  bill_to_customer: payer,
  approver_customer: contact,
};

describe('resolveEstimateRecipient (AUT-4588)', () => {
  it.each([
    ['CUSTOMER', driver],
    ['PAYER', payer],
    ['CONTACT', contact],
  ] as const)('sends the estimate to the %s', (approver_kind, expected) => {
    expect(resolveEstimateRecipient({ ...order, approver_kind })).toBe(
      expected,
    );
  });

  it('stays with the customer when the chosen record is missing', () => {
    expect(
      resolveEstimateRecipient({ approver_kind: 'PAYER', customer: driver }),
    ).toBe(driver);
    expect(
      resolveEstimateRecipient({ approver_kind: 'CONTACT', customer: driver }),
    ).toBe(driver);
  });
});
