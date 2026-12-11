import { OPERATION_TABLE } from './operation-table.js';

describe('revenue group update operation (AUT-2169)', () => {
  const entry = OPERATION_TABLE['FinanceController.updateRevenueGroup'];

  it('is gated by finance.revenue_group.update', () => {
    expect(entry).toMatchObject({
      kind: 'protected',
      permissions: ['finance.revenue_group.update'],
      scope: 'tenant',
    });
  });

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])('refuses %s (403)', (role) => {
    expect(entry.kind === 'protected' ? entry.legacy : []).not.toContain(role);
  });

  it.each(['ADMIN', 'OWNER'])('allows %s', (role) => {
    expect(entry.kind === 'protected' ? entry.legacy : []).toContain(role);
  });
});
