import { describe, expect, it, vi } from 'vitest';
import {
  withLoanerBookingReadPolicy,
  withoutErasedCustomerData,
} from './audit-erased-customers.js';
import { AUDIT_OMITTED_MARKER } from './audit-field-policy.js';

const SECRET = 'Führerschein 12345678';

/** A loan row as written before AUT-3987: the whole booking. */
const oldLoanRow = {
  entity_type: 'LoanerBooking',
  entity_id: 'booking-1',
  entity_label: null,
  before: { id: 'booking-1', status: 'HANDED_OVER', notes: SECRET },
  after: {
    id: 'booking-1',
    status: 'RETURNED',
    damage_notes_in: SECRET,
    customer: { phone: SECRET },
  },
  diff: { damage_notes_out: { before: SECRET, after: null } },
  changed_fields: ['status'],
  redacted_fields: [],
};

describe('loan rows in the audit log', () => {
  it('drops free text on read and keeps the state of the loan', () => {
    const read = withLoanerBookingReadPolicy(oldLoanRow);

    expect(JSON.stringify(read)).not.toContain('12345678');
    expect(read.before).toMatchObject({
      id: 'booking-1',
      status: 'HANDED_OVER',
      notes: AUDIT_OMITTED_MARKER,
    });
    expect(read.after).toMatchObject({ status: 'RETURNED' });
  });

  it('leaves rows of other types untouched', () => {
    const row = { ...oldLoanRow, entity_type: 'WorkshopOrder' };

    expect(withLoanerBookingReadPolicy(row)).toBe(row);
  });

  it('applies the policy in the raw-row reader of MCP and the agent log', async () => {
    const prisma = { auditLog: { findMany: vi.fn() } };

    const read = await withoutErasedCustomerData(prisma as never, 'tenant-1', [
      oldLoanRow,
    ]);

    expect(JSON.stringify(read)).not.toContain('12345678');
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });
});
