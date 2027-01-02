import { describe, expect, it, jest } from '@jest/globals';
import { VehiclePartyRole, VehicleRecordSource } from '@prisma/client';
import { pickStoredPayer } from '../invoices/payer/order-payer.js';
import { setOwnerInTx, toPartyInterval } from './vehicle-party.writer.js';

const ctx = { tenantId: 'tenant-1', today: '2026-11-10' };
const day = (value: string | null) =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);

type Row = {
  id: string;
  tenant_id: string;
  vehicle_id: string;
  customer_id: string;
  role: VehiclePartyRole;
  valid_from: Date | null;
  valid_to: Date | null;
  source: VehicleRecordSource;
  notes: string | null;
};

const row = (
  id: string,
  role: VehiclePartyRole,
  customer_id: string,
  valid_from: string | null = '2025-01-01',
  valid_to: string | null = null,
): Row => ({
  id,
  tenant_id: 'tenant-1',
  vehicle_id: 'veh-1',
  customer_id,
  role,
  valid_from: day(valid_from),
  valid_to: day(valid_to),
  source: VehicleRecordSource.MANUAL,
  notes: 'contract 7',
});

/** A car with a stateful party timeline, so a chain of handovers reads what the last one wrote. */
function car(initial: Row[], holder: string | null, inStock = false) {
  let rows = initial.map((entry) => ({ ...entry }));
  let customerId = holder;
  let created = 0;
  const tx = {
    vehicle: {
      updateMany: jest.fn(
        async ({ data }: { data: { customer_id?: string | null } }) => {
          if (data.customer_id !== undefined) customerId = data.customer_id;
          return { count: 1 };
        },
      ),
      findFirst: jest.fn(async () => ({
        customer_id: customerId,
        inventory_role: inStock ? 'USED' : 'CUSTOMER',
        stock_status: inStock ? 'IN_STOCK' : null,
      })),
    },
    customer: { findFirst: jest.fn(async () => ({ id: 'x' })) },
    auditLog: { create: jest.fn(async () => ({})) },
    customFieldDefinition: { findMany: jest.fn(async () => []) },
    vehicleParty: {
      findMany: jest.fn(async () => rows.map((entry) => ({ ...entry }))),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id'> }) => {
        const next = { ...data, id: `new-${++created}` };
        rows.push(next);
        return next;
      }),
      update: jest.fn(
        async (args: {
          where: { tenant_id_id: { id: string } };
          data: Partial<Row>;
        }) => {
          const found = rows.find((r) => r.id === args.where.tenant_id_id.id)!;
          Object.assign(found, args.data);
          return found;
        },
      ),
      deleteMany: jest.fn(async (args: { where: { id: string } }) => {
        rows = rows.filter((r) => r.id !== args.where.id);
      }),
      delete: jest.fn(
        async (args: { where: { tenant_id_id: { id: string } } }) => {
          rows = rows.filter((r) => r.id !== args.where.tenant_id_id.id);
        },
      ),
    },
  };
  return {
    tx,
    rows: () => rows,
    handOver: (
      to: string | null,
      keep?: string[],
      validFrom?: string,
      leavingStock?: boolean,
    ) =>
      setOwnerInTx(
        tx as never,
        { ...ctx, leavingStock },
        'veh-1',
        to,
        VehicleRecordSource.MANUAL,
        validFrom,
        keep,
      ),
    /** Who the invoice of a new order of this customer goes to; `null` is the customer. */
    payerFor: (customer: string, on = ctx.today) =>
      pickStoredPayer(
        rows.map((r) => toPartyInterval(r as never)),
        { id: customer },
        on,
      ).billToCustomerId,
  };
}

const { BILL_TO, LEASING, DRIVER, WARRANTY_PROVIDER, OWNER } = VehiclePartyRole;

const employerCar = () =>
  car(
    [
      row('owner', OWNER, 'cust-a'),
      row('employer', BILL_TO, 'employer'),
      row('lessor', LEASING, 'lessor'),
      row('driver', DRIVER, 'driver'),
      row('warranty', WARRANTY_PROVIDER, 'insurer'),
    ],
    'cust-a',
  );

describe('parties on a handover (AUT-4697)', () => {
  it('gives B, and after the stock C, no separate payer', async () => {
    const vehicle = employerCar();
    expect(vehicle.payerFor('cust-a')).toBe('employer');

    await vehicle.handOver('cust-b');
    expect(vehicle.payerFor('cust-b')).toBeNull();
    await vehicle.handOver(null);
    await vehicle.handOver('cust-c');

    expect(vehicle.payerFor('cust-c')).toBeNull();
  });

  it('keeps history: ended rows stay, and the past still shows the old payer', async () => {
    const vehicle = employerCar();

    await vehicle.handOver('cust-b');

    expect(vehicle.rows().find((r) => r.id === 'employer')?.valid_to).toEqual(
      day('2026-11-10'),
    );
    expect(vehicle.payerFor('cust-a', '2026-11-09')).toBe('employer');
  });

  it('leaves the warranty provider with the car', async () => {
    const vehicle = employerCar();

    await vehicle.handOver('cust-b');

    expect(
      vehicle.rows().find((r) => r.id === 'warranty')?.valid_to,
    ).toBeNull();
  });

  it('lets a kept payer stay as a period of the new owner', async () => {
    const vehicle = employerCar();

    await vehicle.handOver('cust-b', ['employer']);

    expect(vehicle.payerFor('cust-b')).toBe('employer');
    expect(vehicle.rows().filter((r) => r.customer_id === 'employer')).toEqual([
      expect.objectContaining({ id: 'employer', valid_to: day('2026-11-10') }),
      expect.objectContaining({
        valid_from: day('2026-11-10'),
        valid_to: null,
        notes: 'contract 7',
      }),
    ]);
  });

  it('removes a payer that started on the day of the handover today', async () => {
    const vehicle = car(
      [row('employer', BILL_TO, 'employer', '2026-11-10')],
      'cust-a',
    );

    await vehicle.handOver('cust-b');

    expect(vehicle.payerFor('cust-b')).toBeNull();
    expect(vehicle.tx.auditLog.create).toHaveBeenCalled();
  });

  it('leaves a payer that started after a backdated handover', async () => {
    const vehicle = car(
      [row('new-payer', BILL_TO, 'bank', '2026-11-08')],
      'cust-a',
    );

    await vehicle.handOver('cust-b', [], '2026-11-05');

    expect(vehicle.payerFor('cust-b')).toBe('bank');
  });

  it('changes nothing when the same customer is set again', async () => {
    const vehicle = employerCar();

    await vehicle.handOver('cust-a');

    expect(vehicle.payerFor('cust-a')).toBe('employer');
  });

  it('keeps the payer when a legacy car gets the OWNER row of its own main contact', async () => {
    const vehicle = car([row('employer', BILL_TO, 'employer')], 'cust-a');

    await vehicle.handOver('cust-a');

    expect(vehicle.payerFor('cust-a')).toBe('employer');
  });

  it('keeps the payer when a car that is not stock gets its first holder', async () => {
    const vehicle = car([row('employer', BILL_TO, 'employer')], null);

    await vehicle.handOver('cust-a');

    expect(vehicle.payerFor('cust-a')).toBe('employer');
    // From the new owner's day on, so the old payer list does not name it.
    expect(vehicle.rows().filter((r) => r.role === BILL_TO)).toEqual([
      expect.objectContaining({ valid_to: day(ctx.today) }),
      expect.objectContaining({ valid_from: day(ctx.today), valid_to: null }),
    ]);
  });

  it.each([OWNER, VehiclePartyRole.PREVIOUS_OWNER])(
    'ends the payer when the earlier holder was removed (%s)',
    async (role) => {
      // A was removed as holder, the employer stayed; then C takes the car.
      const vehicle = car(
        [
          row('former', role, 'cust-a', '2025-01-01', '2026-06-01'),
          row('employer', BILL_TO, 'employer'),
        ],
        null,
      );

      await vehicle.handOver('cust-c');

      expect(vehicle.payerFor('cust-c')).toBeNull();
    },
  );

  it.each([
    ['is stock', true, false],
    ['leaves stock with its sale', false, true],
  ])(
    'ends the payer of a car that %s when it gets a holder',
    async (_case, inStock, leavingStock) => {
      const vehicle = car(
        [row('employer', BILL_TO, 'employer')],
        null,
        inStock,
      );

      await vehicle.handOver('cust-b', [], undefined, leavingStock);

      expect(vehicle.payerFor('cust-b')).toBeNull();
    },
  );
});
