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
    const findMany = jest.fn().mockResolvedValue([
      { ...emptied, id: 'clean' },
      { ...emptied, id: 'back', first_name: 'Erika', email: 'e@example.com' },
    ]);

    const report = await reportRefilledErasedCustomers({
      auditLog: {
        findMany: jest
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
    const findMany = jest.fn();

    await expect(
      reportRefilledErasedCustomers({
        auditLog: { findMany: jest.fn().mockResolvedValue([]) },
        customer: { findMany },
      } as never),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
