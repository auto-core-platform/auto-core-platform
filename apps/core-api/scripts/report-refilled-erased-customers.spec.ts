import { describe, expect, it, vi } from 'vitest';
import { refilledCustomerFields } from '../src/custom-fields/customer-erasure-refilled.js';
import { reportRefilledErasedCustomers } from './report-refilled-erased-customers.js';

const emptied = {
  tenant_id: 't-1',
  first_name: 'Anonymisiert',
  last_name: 'Kunde',
  custom_fields: {},
  email: null,
};

describe('report of erased customers that hold data again (AUT-4698)', () => {
  it('lists only the refilled ones, with field names and no values', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { ...emptied, id: 'clean' },
      { ...emptied, id: 'back', first_name: 'Erika', email: 'e@example.com' },
    ]);

    const report = await reportRefilledErasedCustomers({
      auditLog: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ entity_id: 'clean' }, { entity_id: 'back' }]),
      },
      customer: { findMany },
    } as never);

    expect(report).toEqual([
      { tenantId: 't-1', customerId: 'back', fields: ['email', 'first_name'] },
    ]);
  });

  it('reads no customer when nobody was erased', async () => {
    const findMany = vi.fn();

    await expect(
      reportRefilledErasedCustomers({
        auditLog: { findMany: vi.fn().mockResolvedValue([]) },
        customer: { findMany },
      } as never),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

/** AUT-4698: everything the erasure empties counts as "holds data again". */
const emptyRecord = {
  first_name: 'Anonymisiert',
  last_name: 'Kunde',
  custom_fields: {},
  field_history: null,
  legacy_restricted_reason: null,
  eInvoiceRequirements: [
    {
      electronic_address: null,
      electronic_address_scheme: null,
      buyer_reference: null,
    },
  ],
};
const recipient = (row: Record<string, string>) => ({
  eInvoiceRequirements: [row],
});

describe('what counts as refilled, per source', () => {
  it('finds nothing on a cleanly erased record', () => {
    expect(refilledCustomerFields(emptyRecord)).toEqual([]);
    expect(
      refilledCustomerFields({ ...emptyRecord, field_history: [] }),
    ).toEqual([]);
  });

  it.each([
    [{ email: 'a@example.com' }, 'email'],
    [{ first_name: 'Anna' }, 'first_name'],
    [{ custom_fields: { note: 'x' } }, 'custom_fields'],
    [{ field_history: [{ field: 'email' }] }, 'field_history'],
    [{ legacy_restricted_reason: 'Anna asked' }, 'legacy_restricted_reason'],
    [
      recipient({ electronic_address: 'a@example.com' }),
      'e_invoice_recipient.electronic_address',
    ],
    [
      recipient({ electronic_address_scheme: 'EM' }),
      'e_invoice_recipient.electronic_address_scheme',
    ],
    [
      recipient({ buyer_reference: 'Anna' }),
      'e_invoice_recipient.buyer_reference',
    ],
  ])('reports %j as %s, also in the production report', async (data, field) => {
    const customer = { ...emptyRecord, ...data };

    expect(refilledCustomerFields(customer)).toEqual([field]);
    await expect(
      reportRefilledErasedCustomers({
        auditLog: {
          findMany: vi.fn().mockResolvedValue([{ entity_id: 'c-1' }]),
        },
        customer: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ ...customer, id: 'c-1', tenant_id: 't-1' }]),
        },
      } as never),
    ).resolves.toEqual([
      { tenantId: 't-1', customerId: 'c-1', fields: [field] },
    ]);
  });
});
