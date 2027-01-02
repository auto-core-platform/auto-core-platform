import { describe, expect, it, vi } from 'vitest';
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

  async function load(
    rows: { id: string }[],
    holderId: string | null = 'kombi',
  ) {
    const documents = (ids: (string | null)[]) =>
      vi.fn().mockResolvedValue(ids.map((customer_id) => ({ customer_id })));
    const prisma = {
      workshopOrder: { findMany: documents(rows.map((entry) => entry.id)) },
      salesOrder: { findMany: documents(['kombi', null]) },
      invoice: { findMany: documents(rows.map((entry) => entry.id)) },
      legacyDocument: { findMany: documents([]) },
      customer: { findMany: vi.fn().mockResolvedValue(rows) },
    };
    const result = await loadVehicleOtherCustomers(
      prisma as unknown as PrismaService,
      { ...scope, holderId },
    );
    return { result, prisma };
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

  it('asks once per customer and leaves the holder and empty ids out', async () => {
    const { prisma } = await load([row('huber', [])]);

    expect(prisma.customer.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      id: { in: ['huber'] },
    });
  });

  it('reads documents only of the tenant, this vehicle and the authorized sites', async () => {
    const { prisma } = await load([]);

    const byVehicle = { tenant_id: 'tenant-1', vehicle_id: 'vehicle-1' };
    const atSites = { ...byVehicle, site_id: { in: ['site-1'] } };
    expect(prisma.workshopOrder.findMany.mock.calls[0][0].where).toEqual(
      atSites,
    );
    expect(prisma.salesOrder.findMany.mock.calls[0][0].where).toEqual(atSites);
    expect(prisma.invoice.findMany.mock.calls[0][0].where).toEqual(atSites);
    expect(prisma.legacyDocument.findMany.mock.calls[0][0].where).toEqual(
      byVehicle,
    );
  });

  it('does not look up customers when only the holder is on documents', async () => {
    const { result, prisma } = await load([]);

    expect(result).toEqual([]);
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
  });

  it('lists every document customer of a vehicle without a holder', async () => {
    const { prisma } = await load([], null);

    expect(prisma.customer.findMany.mock.calls[0][0].where.id).toEqual({
      in: ['kombi'],
    });
  });
});
