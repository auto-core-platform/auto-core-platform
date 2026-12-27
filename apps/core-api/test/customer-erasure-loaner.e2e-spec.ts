import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { setLoanerNowForTests } from '../src/loaner-vehicles/loaner-clock.js';
import { CustomerConsentRetentionService } from '../src/customer-consent/customer-consent-retention.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const SECRET = 'Führerschein 12345678 Tel +43 660 1234567';
const DAY = 24 * 60 * 60 * 1000;

describe('Customer erasure with loaner loans (AUT-3987, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let admin: string;
  let sales: string;
  let otherAdmin: string;
  let loanerVehicleId: string;
  let legalEntityId: string;
  let customerId: string;
  /** All loan dates derive from this clock. */
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY);

  const http = () => request(app.getHttpServer());
  const erase = (body?: Record<string, unknown>) =>
    http()
      .post(`/api/customers/${customerId}/erase`)
      .set('Authorization', admin)
      .send(body ?? {});
  const records = (auth = admin) =>
    http()
      .get('/api/workshop/loaner-driver-records')
      .set('Authorization', auth);
  /** Runs the daily retention job for the tenant and returns how many records it anonymised. */
  const purge = async (when: Date) => {
    await runWithTenantContext(tenantId, () =>
      app.get(CustomerConsentRetentionService).purgeForTenant(tenantId, when),
    );
    return prisma.loanerDriverRecord.count({
      where: { tenant_id: tenantId, anonymised_at: when },
    });
  };
  const monthsLater = (months: number) => {
    const date = new Date(now);
    date.setUTCMonth(date.getUTCMonth() + months);
    return date;
  };

  function createBooking(
    status: 'RESERVED' | 'HANDED_OVER' | 'RETURNED',
    offsetDays: number,
  ) {
    return prisma.loanerBooking.create({
      data: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        customer_id: customerId,
        planned_from: at(offsetDays),
        planned_to: at(offsetDays + 1),
        status,
        ...(status !== 'RESERVED' && { handed_over_at: at(offsetDays) }),
        ...(status === 'RETURNED' && { returned_at: now }),
        notes: SECRET,
        damage_notes_out: SECRET,
        damage_notes_in: SECRET,
        ...(status === 'RETURNED' && {
          fee_waived_at: now,
          fee_waived_reason: SECRET,
        }),
      },
    });
  }

  /** A returned loan of 3 days at 39.00 that is neither billed nor waived. */
  async function createOpenFee(
    on: { fee_sales_order_id?: string; fee_line_item_id?: string } = {},
  ) {
    const { id } = await createBooking('RETURNED', -3);
    return prisma.loanerBooking.update({
      where: { tenant_id: tenantId, id },
      data: {
        fee_quantity_days: 3,
        fee_unit_price_cents: 3900,
        fee_waived_at: null,
        fee_waived_reason: null,
        ...on,
      },
    });
  }

  async function blockers() {
    const { body } = await http()
      .get(`/api/customers/${customerId}/erasure-status`)
      .set('Authorization', admin)
      .expect(200);
    return body.blockers as {
      items: unknown[];
      countsByCategory: Record<string, number>;
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    setLoanerNowForTests(now);
    const tenant = await createTestTenant(basePrisma, 'aut3987');
    const other = await createTestTenant(basePrisma, 'aut3987x');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    admin = await createMemberBearer(basePrisma, auth, tenant, 'OWNER');
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    otherAdmin = await createMemberBearer(basePrisma, auth, other, 'OWNER');

    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
      })
    ).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        plate: 'W-LEIH1',
      },
    });
    loanerVehicleId = (
      await prisma.loanerVehicle.create({
        data: {
          tenant_id: tenantId,
          site_id: await resolveTestMainSiteId(basePrisma, tenantId),
          vehicle_id: vehicle.id,
          display_name: 'Pool Octavia',
        },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: 'Erika',
          last_name: 'Lenkerin',
          phone: '+43 660 1234567',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
      })
    ).id;
  });

  afterAll(async () => {
    setLoanerNowForTests(undefined);
    await teardownTestApp(app);
  });

  it('refuses the erasure while the loaner is with the customer and changes nothing', async () => {
    await createBooking('HANDED_OVER', -1);

    const refused = await erase({ confirmOpenReservations: true }).expect(409);

    expect(refused.body).toMatchObject({
      code: 'CUSTOMER_ERASE_LOANER_OUT',
      plates: 'W-LEIH1',
    });
    const customer = await prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
    });
    expect(customer.last_name).toBe('Lenkerin');
    expect(customer.phone).toBe('+43 660 1234567');
  });

  it('names open reservations first and cancels them once confirmed', async () => {
    const reservation = await createBooking('RESERVED', 5);

    const refused = await erase().expect(409);
    expect(refused.body.code).toBe('CUSTOMER_ERASE_OPEN_RESERVATIONS');
    expect(refused.body.reservations).toContain('W-LEIH1 (');
    await expect(
      prisma.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id: reservation.id },
      }),
    ).resolves.toMatchObject({ status: 'RESERVED', notes: SECRET });

    await erase({ confirmOpenReservations: true }).expect(201);

    await expect(
      prisma.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id: reservation.id },
      }),
    ).resolves.toMatchObject({ status: 'CANCELLED', notes: null });
  });

  it('refuses while the cost of a returned loan is still to be billed, until it is waived (AUT-2819)', async () => {
    // The waiver works at the active site only.
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const user = await basePrisma.user.update({
      where: { firebaseUid: `e2e-owner-${tenantId}` },
      data: { active_site_id: siteId },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    const booking = await createOpenFee();

    const refused = await erase().expect(409);

    expect(refused.body.code).toBe('CUSTOMER_ERASURE_BLOCKED');
    expect((await blockers()).items).toEqual([
      expect.objectContaining({
        category: 'OPEN_LOANER_FEE',
        id: booking.id,
        reference: 'W-LEIH1',
        loanerFee: expect.objectContaining({
          href: '/workshop/loaner-vehicles',
        }),
      }),
    ]);

    await http()
      .post(`/api/workshop/loaner-fees/${booking.id}/waive`)
      .set('Authorization', admin)
      .send({ reason: 'Kulanz' })
      .expect(201);
    await erase().expect(201);
  });

  it('counts a loaner cost on a sales order once, with the order (AUT-2819)', async () => {
    const order = await prisma.salesOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: await resolveTestMainSiteId(basePrisma, tenantId),
        order_number: 'SO-LEIH-1',
        customer_id: customerId,
        status: 'DRAFT',
        total_amount: 97.5,
      },
    });
    await createOpenFee({ fee_sales_order_id: order.id });

    expect((await blockers()).countsByCategory).toEqual({
      OPEN_SALES_ORDER: 1,
    });

    // A cancelled order bills nothing: the cost is open again.
    await prisma.salesOrder.update({
      where: { tenant_id: tenantId, id: order.id },
      data: { status: 'CANCELLED' },
    });
    expect((await blockers()).countsByCategory).toEqual({ OPEN_LOANER_FEE: 1 });
  });

  it('counts a loaner cost on a workshop order with the order, and not at all once billed (AUT-2819)', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: await resolveTestMainSiteId(basePrisma, tenantId),
        customer_id: customerId,
        vehicle_id: vehicle.id,
        order_number: 'WO-LEIH-1',
        status: 'IN_PROGRESS',
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Service',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'LABOR',
        item_no: 'LEIH',
        description: 'Leihwagen',
        quantity: 3,
        unit_price: 32.5,
      },
    });
    await createOpenFee({ fee_line_item_id: line.id });
    const inStatus = async (status: 'INVOICED' | 'CANCELLED') => {
      await prisma.workshopOrder.update({
        where: { tenant_id: tenantId, id: order.id },
        data: { status },
      });
      return (await blockers()).countsByCategory;
    };

    expect((await blockers()).countsByCategory).toEqual({
      OPEN_WORKSHOP_ORDER: 1,
    });
    await expect(inStatus('INVOICED')).resolves.toEqual({});
    await expect(inStatus('CANCELLED')).resolves.toEqual({
      OPEN_LOANER_FEE: 1,
    });
  });

  it('clears the loan texts and keeps only name, address, period and plate', async () => {
    const booking = await createBooking('RETURNED', -3);
    await prisma.loanerVehicleDamage.create({
      data: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        booking_id: booking.id,
        phase: 'RETURN',
        zone: 'FRONT',
        note: SECRET,
      },
    });

    await erase().expect(201);

    await expect(
      prisma.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenantId, id: booking.id },
      }),
    ).resolves.toMatchObject({
      notes: null,
      damage_notes_out: null,
      damage_notes_in: null,
      fee_waived_reason: null,
      fee_waived_at: now,
    });
    const damage = await prisma.loanerVehicleDamage.findFirstOrThrow({
      where: { tenant_id: tenantId, booking_id: booking.id },
    });
    expect(damage.note).not.toContain('12345678');
    const logged = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, entity_type: 'LoanerBooking' },
    });
    expect(JSON.stringify(logged)).not.toContain('12345678');

    const listed = await records().expect(200);
    expect(listed.body.data).toEqual([
      expect.objectContaining({
        firstName: 'Erika',
        lastName: 'Lenkerin',
        addressStreet: 'Teststraße 1',
        addressCity: 'Wien',
        plate: 'W-LEIH1',
        handedOverAt: at(-3).toISOString(),
        returnedAt: now.toISOString(),
        holdReason: null,
      }),
    ]);
    expect(JSON.stringify(listed.body)).not.toContain('1234567');
  });

  it('erases a refilled record again and keeps the first driver record of a loan (AUT-4698)', async () => {
    await createBooking('RETURNED', -3);
    await erase().expect(201);
    await prisma.customer.update({
      where: { id: customerId },
      data: { first_name: 'Wieder', last_name: 'Da' },
    });

    await erase().expect(201);

    const listed = await records().expect(200);
    expect(listed.body.data).toEqual([
      expect.objectContaining({ firstName: 'Erika', lastName: 'Lenkerin' }),
    ]);
  });

  it('hides the loan texts of audit rows written before the field policy', async () => {
    const booking = await createBooking('RETURNED', -3);
    const oldRow = { id: booking.id, status: 'RETURNED', notes: SECRET };
    await prisma.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'LoanerBooking',
        entity_id: booking.id,
        action: 'UPDATE',
        actor_type: 'USER',
        before: { ...oldRow, damage_notes_out: SECRET },
        after: { ...oldRow, damage_notes_in: SECRET },
        diff: { notes: { before: SECRET, after: null } },
      },
    });

    await erase().expect(201);

    const response = await http()
      .get('/api/audit-logs')
      .query({ entityType: 'LoanerBooking', entityId: booking.id })
      .set('Authorization', admin)
      .expect(200);
    expect(response.body.data.length).toBeGreaterThan(0);
    expect(JSON.stringify(response.body)).not.toContain('12345678');
    expect(JSON.stringify(response.body)).toContain('RETURNED');
  });

  it('shows the retained data only to the service lead of the same tenant', async () => {
    await createBooking('RETURNED', -3);
    await erase().expect(201);

    await records(sales).expect(403);
    const foreign = await records(otherAdmin).expect(200);
    expect(foreign.body.data).toEqual([]);
    const own = await records().expect(200);
    await http()
      .put(`/api/workshop/loaner-driver-records/${own.body.data[0].id}/hold`)
      .set('Authorization', sales)
      .send({ reason: 'OPEN_INQUIRY' })
      .expect(403);
    await http()
      .put(`/api/workshop/loaner-driver-records/${own.body.data[0].id}/hold`)
      .set('Authorization', otherAdmin)
      .send({ reason: 'OPEN_INQUIRY' })
      .expect(404);
  });

  it('anonymises after 13 months in Austria and not before', async () => {
    await createBooking('RETURNED', -3);
    await erase().expect(201);

    await expect(purge(monthsLater(12))).resolves.toBe(0);
    await expect(purge(monthsLater(14))).resolves.toBe(1);

    const stored = await prisma.loanerDriverRecord.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    expect(stored).toMatchObject({
      first_name: null,
      last_name: null,
      address_street: null,
      address_city: null,
      plate: 'W-LEIH1',
    });
    const listed = await records().expect(200);
    expect(listed.body.data).toEqual([]);
  });

  it('keeps a record with a hold past the period until the hold is removed', async () => {
    await createBooking('RETURNED', -3);
    await erase().expect(201);
    const [{ id }] = (await records().expect(200)).body.data;
    const setHold = (reason: string | null) =>
      http()
        .put(`/api/workshop/loaner-driver-records/${id}/hold`)
        .set('Authorization', admin)
        .send({ reason });

    await setHold('LEGAL_DISPUTE').expect(200);
    await expect(purge(monthsLater(40))).resolves.toBe(0);
    setLoanerNowForTests(monthsLater(40));
    expect((await records().expect(200)).body.data).toHaveLength(1);

    await setHold(null).expect(200);
    await expect(purge(monthsLater(40))).resolves.toBe(1);
  });

  it('accepts 12 to 36 months per legal entity and applies them', async () => {
    const setMonths = (loanerDriverRetentionMonths: number) =>
      http()
        .patch(`/api/legal-entities/${legalEntityId}`)
        .set('Authorization', admin)
        .send({ loanerDriverRetentionMonths });
    await setMonths(11).expect(400);
    await setMonths(37).expect(400);
    await setMonths(24).expect(200);

    await createBooking('RETURNED', -3);
    await erase().expect(201);

    await expect(purge(monthsLater(14))).resolves.toBe(0);
    await expect(purge(monthsLater(25))).resolves.toBe(1);
  });
});
