import { VehiclePartyRole } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadVehicleOtherCustomers } from './vehicle-other-customers.query.js';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('loadVehicleOtherCustomers', () => {
  const scope = {
    tenantId: 'tenant-1',
    vehicleId: 'vehicle-1',
    holderId: 'kombi',
    authorizedSiteIds: ['site-1'],
    invoiceSiteWhere: { site_id: { in: ['site-1'] } },
    today: '2026-03-10',
  };

  const row = (id: string, vehicle_parties: unknown[]) => ({
    id,
    first_name: 'Johanna',
    last_name: 'Huber',
    company_name: null,
    vehicle_parties,
  });

  async function load(rows: unknown[], holderId: string | null = 'kombi') {
    const findMany = jest.fn().mockResolvedValue(rows);
    const result = await loadVehicleOtherCustomers(
      { customer: { findMany } } as unknown as PrismaService,
      { ...scope, holderId },
    );
    return { result, where: findMany.mock.calls[0][0].where };
  }

  it('flags an ended owner as previous owner, also on the day of the hand-over', async () => {
    const { result } = await load([
      row('huber', [
        {
          role: VehiclePartyRole.OWNER,
          valid_from: null,
          valid_to: day('2026-03-10'),
        },
      ]),
    ]);

    expect(result).toEqual([
      {
        id: 'huber',
        name: 'Johanna Huber',
        previous_owner: true,
        current_party: false,
      },
    ]);
  });

  it('flags an imported PREVIOUS_OWNER row as previous owner, never as current party', async () => {
    const { result } = await load([
      row('huber', [
        {
          role: VehiclePartyRole.PREVIOUS_OWNER,
          valid_from: null,
          valid_to: null,
        },
      ]),
    ]);

    expect(result[0]).toMatchObject({
      previous_owner: true,
      current_party: false,
    });
  });

  it('keeps a running payer as current party and a stranger as neither', async () => {
    const { result } = await load([
      row('leasing', [
        {
          role: VehiclePartyRole.BILL_TO,
          valid_from: day('2026-01-01'),
          valid_to: null,
        },
      ]),
      row('insurer', []),
    ]);

    expect(result).toMatchObject([
      { previous_owner: false, current_party: true },
      { previous_owner: false, current_party: false },
    ]);
  });

  it('leaves the holder out and reads only the tenant, this vehicle and the authorized sites', async () => {
    const { where } = await load([]);

    expect(where.tenant_id).toBe('tenant-1');
    expect(where.id).toEqual({ not: 'kombi' });
    const atSites = {
      tenant_id: 'tenant-1',
      vehicle_id: 'vehicle-1',
      site_id: { in: ['site-1'] },
    };
    expect(where.OR[0]).toEqual({ workshop_orders: { some: atSites } });
    expect(where.OR[1]).toEqual({ sales_orders: { some: atSites } });
    expect(where.OR[2]).toEqual({ invoices: { some: atSites } });
  });

  it('lists every document customer of a vehicle without a holder', async () => {
    const { where } = await load([], null);

    expect(where.id).toBeUndefined();
  });
});
