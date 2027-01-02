import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  ERASED_BOOKING_EMAIL,
  anonymizeBookingRequests,
  anonymizeImportRows,
  anonymizeSalesDeliveries,
  clearOrderCallbackPhones,
  clearUnsignedRepairOrders,
} from './customer-erasure-residue.js';

const TENANT = 'tenant-1';
const CUSTOMER = 'cust-1';
const MAX = { first_name: 'Max', last_name: 'Muster', company_name: null };

function makeTx() {
  return {
    site: { findMany: vi.fn().mockResolvedValue([{ id: 'site-1' }]) },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'wo-1', online_booking_request_id: 'br-1' },
        { id: 'wo-2', online_booking_request_id: null },
      ]),
    },
    workshopBookingRequest: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'br-2', customer_name: 'Max Muster' },
        { id: 'br-1', customer_name: 'Max Muster' },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    customer: { findMany: vi.fn().mockResolvedValue([]) },
    importJob: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'job-1', source_system: 'legacy-dms' }]),
    },
    externalIdMapping: { findMany: vi.fn().mockResolvedValue([]) },
    importJobRow: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
  };
}

describe('customer erasure residue (AUT-2818)', () => {
  it('clears who picked up the deliveries of the customer and why goods came back (AUT-4530, AUT-4534)', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const updateReturns = vi.fn().mockResolvedValue({ count: 1 });

    await anonymizeSalesDeliveries(
      {
        salesDelivery: { updateMany },
        salesDeliveryReturn: { updateMany: updateReturns },
      } as never,
      TENANT,
      CUSTOMER,
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT,
        customer_id: CUSTOMER,
        picked_up_by: { not: null },
      },
      data: { picked_up_by: null },
    });
    expect(updateReturns).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT,
        delivery_line: { delivery: { customer_id: CUSTOMER } },
        reason: { not: null },
      },
      data: { reason: null },
    });
  });

  it('deletes only unsigned repair order sheets and the waiver reason; signed ones stay (AUT-4909)', async () => {
    const deleteMany = vi.fn((_args: object) => Promise.resolve({ count: 1 }));
    const updateMany = vi.fn((_args: object) => Promise.resolve({ count: 1 }));
    await clearUnsignedRepairOrders(
      {
        workshopRepairOrder: { deleteMany },
        workshopOrder: { updateMany },
      } as unknown as Parameters<typeof clearUnsignedRepairOrders>[0],
      't1',
      'c1',
    );
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        status: 'PRINTED',
        workshop_order: {
          OR: [{ customer_id: 'c1' }, { bill_to_customer_id: 'c1' }],
        },
      },
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 't1',
        customer_id: 'c1',
        repair_order_waiver_reason: { not: null },
      },
      data: { repair_order_waiver_reason: null },
    });
  });

  it('clears callback number and intake snapshot of the customer’s orders (AUT-4905)', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });

    await clearOrderCallbackPhones(
      { workshopOrder: { updateMany } } as never,
      TENANT,
      CUSTOMER,
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT,
        customer_id: CUSTOMER,
        OR: [
          { callback_phone: { not: null } },
          { intake_snapshot: { not: Prisma.DbNull } },
        ],
      },
      data: { callback_phone: null, intake_snapshot: Prisma.DbNull },
    });
  });

  it('anonymises the booking requests of the customer, tenant-scoped, matching by order link and e-mail', async () => {
    const tx = makeTx();
    const count = await anonymizeBookingRequests(
      tx as never,
      TENANT,
      CUSTOMER,
      '  Max@Example.com ',
      MAX,
    );
    expect(count).toBe(2);
    expect(tx.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT,
          customer_id: CUSTOMER,
          OR: [{ site_id: { in: ['site-1'] } }, { site_id: null }],
        },
      }),
    );
    expect(tx.workshopBookingRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT,
          OR: [
            { attached_order_id: { in: ['wo-1', 'wo-2'] } },
            { email_normalized: 'max@example.com' },
          ],
        },
      }),
    );
    const update = tx.workshopBookingRequest.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({
      tenant_id: TENANT,
      id: { in: ['br-1', 'br-2'] },
    });
    expect(update.data).toMatchObject({
      customer_name: 'Anonymisiert',
      email: ERASED_BOOKING_EMAIL,
      email_normalized: ERASED_BOOKING_EMAIL,
      phone: null,
      message: null,
      otp_hash: null,
    });
  });

  it('AUT-4311: keeps the requests of another customer on the same address', async () => {
    const tx = makeTx();
    tx.customer.findMany.mockResolvedValue([
      { first_name: 'Erika', last_name: 'Muster', company_name: null },
    ]);
    const request = (id: string, customer_name: string) => ({
      id,
      customer_name,
      attached_order_id: null,
    });
    tx.workshopBookingRequest.findMany.mockResolvedValue([
      request('br-own', 'Max Muster'),
      request('br-erika', 'Erika Muster'),
      request('br-kid', 'Kind Muster'),
    ]);

    await anonymizeBookingRequests(
      tx as never,
      TENANT,
      CUSTOMER,
      'max@example.com',
      MAX,
    );

    expect(
      tx.workshopBookingRequest.updateMany.mock.calls[0][0].where.id.in,
    ).toEqual(expect.not.arrayContaining(['br-erika']));
    expect(
      tx.workshopBookingRequest.updateMany.mock.calls[0][0].where.id.in,
    ).toEqual(expect.arrayContaining(['br-own', 'br-kid']));
  });

  it.each([
    [
      'a namesake',
      { first_name: 'Max', last_name: 'Muster', company_name: null },
    ],
    [
      'a company with the same contact name',
      { first_name: 'Max', last_name: 'Muster', company_name: 'Muster GmbH' },
    ],
  ])(
    'AUT-4311: erases the own request although %s shares the address',
    async (_label, other) => {
      const tx = makeTx();
      tx.customer.findMany.mockResolvedValue([other]);
      tx.workshopBookingRequest.findMany.mockResolvedValue([
        {
          id: 'br-own',
          customer_name: 'Max Muster',
          attached_order_id: null,
        },
        {
          id: 'br-company',
          customer_name: 'Muster GmbH',
          attached_order_id: null,
        },
      ]);

      await anonymizeBookingRequests(
        tx as never,
        TENANT,
        CUSTOMER,
        'max@example.com',
        MAX,
      );

      const erased =
        tx.workshopBookingRequest.updateMany.mock.calls[0][0].where.id.in;
      expect(erased).toContain('br-own');
      // The company's own name is not the erased person's: its request stays with the company.
      expect(erased.includes('br-company')).toBe(other.company_name === null);
    },
  );

  it('writes nothing when the customer has no booking request', async () => {
    const tx = makeTx();
    tx.workshopOrder.findMany.mockResolvedValue([]);
    tx.workshopBookingRequest.findMany.mockResolvedValue([]);
    await expect(
      anonymizeBookingRequests(tx as never, TENANT, CUSTOMER, null, MAX),
    ).resolves.toBe(0);
    expect(tx.workshopBookingRequest.updateMany).not.toHaveBeenCalled();
  });

  it('clears the personal payload of the customer import rows in this tenant only', async () => {
    const tx = makeTx();
    await expect(
      anonymizeImportRows(tx as never, TENANT, CUSTOMER),
    ).resolves.toBe(2);
    expect(tx.importJob.findMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, entity_type: 'CUSTOMER' },
      select: { id: true, source_system: true },
    });
    expect(tx.importJobRow.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT,
        import_job_id: { in: ['job-1'] },
        entity_id: CUSTOMER,
      },
      data: {
        normalized_json: Prisma.DbNull,
        before_snapshot_json: Prisma.DbNull,
        errors_json: Prisma.DbNull,
        warnings_json: Prisma.DbNull,
      },
    });
  });

  it('removes the erased customer from the rows of other persons, keeping their data (AUT-3476)', async () => {
    const tx = makeTx();
    tx.externalIdMapping.findMany.mockResolvedValue([
      { source_system: 'legacy-dms', external_id: 'K1' },
    ]);
    tx.importJobRow.findMany.mockResolvedValue([
      {
        import_job_id: 'job-1',
        row_no: 2,
        normalized_json: {
          first_name: 'Bernd',
          email_match: { name: 'Anna Mayr', external_id: 'K1' },
          name_change: { from: 'Anna Mayr', to: 'Bernd Mayr' },
        },
      },
    ]);
    await anonymizeImportRows(tx as never, TENANT, CUSTOMER);

    expect(tx.importJobRow.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: TENANT,
      OR: [
        {
          normalized_json: {
            path: ['email_match', 'customer_id'],
            equals: CUSTOMER,
          },
        },
        {
          import_job_id: { in: ['job-1'] },
          normalized_json: {
            path: ['email_match', 'external_id'],
            equals: 'K1',
          },
        },
      ],
    });
    expect(tx.importJobRow.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, import_job_id: 'job-1', row_no: 2 },
      data: { normalized_json: { first_name: 'Bernd' } },
    });
  });
});
