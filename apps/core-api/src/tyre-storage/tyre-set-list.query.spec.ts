import { buildTyreSetListWhere } from './tyre-set-list.query.js';

describe('buildTyreSetListWhere', () => {
  const whereFor = (status?: string) =>
    buildTyreSetListWhere('tenant-1', 'site-1', {
      status: status as never,
    });

  it('includes legacy RETURNED rows in the Am Fahrzeug filter', () => {
    expect(whereFor('ON_VEHICLE').status).toEqual({
      in: ['ON_VEHICLE', 'RETURNED'],
    });
  });

  it.each(['RETURNED', 'IN_STORAGE', 'NEW', 'DISPOSED'] as const)(
    'matches %s exactly',
    (status) => {
      expect(whereFor(status).status).toBe(status);
    },
  );

  it('does not constrain status when the filter is empty', () => {
    expect(whereFor().status).toBeUndefined();
  });
});
