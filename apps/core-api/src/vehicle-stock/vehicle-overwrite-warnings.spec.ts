import { describe, expect, it, vi } from 'vitest';
import { collectOverwriteWarnings } from './vehicle-overwrite-warnings.js';
import { buildLotStockPayload } from './vehicle-purchase.helpers.js';

const OWNER = 'cust-owner';
const SELLER = 'cust-seller';

function client(options: { parties?: unknown[]; orders?: unknown[] } = {}) {
  const names: Record<string, unknown> = {
    [OWNER]: { first_name: 'Anna', last_name: 'Wagner', company_name: null },
    [SELLER]: {
      first_name: 'Max',
      last_name: 'Mustermann',
      company_name: null,
    },
  };
  return {
    vehicleParty: {
      findMany: vi.fn(async () => options.parties ?? []),
    },
    customer: {
      findFirst: vi.fn(
        async ({ where }: { where: { id: string } }) => names[where.id],
      ),
    },
    vendor: { findFirst: vi.fn(async () => ({ name: 'Demo Vendor' })) },
    workshopOrder: { findMany: vi.fn(async () => options.orders ?? []) },
  } as any;
}

const vehicle = {
  id: 'veh-1',
  customer_id: OWNER,
  plate: 'W 7741 UA',
  mileage: 80000,
};

describe('collectOverwriteWarnings (AUT-3577)', () => {
  it('names the owner, the seller, the kept plate, the lower mileage and open orders', async () => {
    const db = client({
      orders: [{ id: 'wo-1', order_number: 'WO-2026-0063' }],
    });

    await expect(
      collectOverwriteWarnings({
        client: db,
        tenantId: 't1',
        vehicle,
        incoming: { customer_id: SELLER, plate: null, mileage: 5 },
      }),
    ).resolves.toEqual({
      currentOwner: 'Anna Wagner',
      sellerName: 'Max Mustermann',
      currentPlate: 'W 7741 UA',
      currentMileage: '80000',
      newMileage: '5',
      openOrders: JSON.stringify([{ id: 'wo-1', number: 'WO-2026-0063' }]),
    });
    for (const call of [
      db.vehicleParty.findMany,
      db.customer.findFirst,
      db.workshopOrder.findMany,
    ]) {
      expect(call).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 't1' }),
        }),
      );
    }
  });

  it('is empty when the owner sells with the same or a higher mileage', async () => {
    await expect(
      collectOverwriteWarnings({
        client: client(),
        tenantId: 't1',
        vehicle,
        incoming: { customer_id: OWNER, plate: 'w-7741-ua', mileage: 80000 },
      }),
    ).resolves.toEqual({});
  });

  it('prefers the active OWNER party over the vehicle customer and names a vendor seller', async () => {
    const db = client({
      parties: [
        {
          id: 'p1',
          role: 'OWNER',
          customer_id: OWNER,
          valid_from: null,
          valid_to: null,
        },
      ],
    });

    await expect(
      collectOverwriteWarnings({
        client: db,
        tenantId: 't1',
        vehicle: { ...vehicle, customer_id: SELLER },
        incoming: { vendor_id: 'v1', plate: 'L 1 AB' },
      }),
    ).resolves.toEqual({
      currentOwner: 'Anna Wagner',
      sellerName: 'Demo Vendor',
      currentPlate: 'W 7741 UA',
      newPlate: 'L 1 AB',
    });
  });
});

describe('buildLotStockPayload for a known vehicle (AUT-3577)', () => {
  const purchase = {
    make: 'Audi',
    model: 'A4',
    year: 2018,
    plate: null,
    color: '',
    mileage: null,
    engine_code: null,
    purchase_price: 1 as any,
    received_at: null,
    inventory_role: 'USED' as const,
    tax_basis: null,
  };

  it('leaves stored values alone where the purchase is empty', () => {
    const data = buildLotStockPayload(purchase, { plate: 'W 7741 UA' });

    expect(data.plate).toBeUndefined();
    expect(data.color).toBeUndefined();
    expect(data.mileage).toBeUndefined();
    expect(data).not.toHaveProperty('plate_normalized');
    expect(data).not.toHaveProperty('identity_resolution_token');
  });

  it('keeps a mileage of zero', () => {
    const data = buildLotStockPayload(
      { ...purchase, mileage: 0 },
      { plate: null },
    );

    expect(data.mileage).toBe(0);
  });
});
