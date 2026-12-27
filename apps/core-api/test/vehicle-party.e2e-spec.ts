import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Vehicle parties (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantA: Awaited<ReturnType<typeof createE2eTenant>>;
  let tenantB: Awaited<ReturnType<typeof createE2eTenant>>;
  let seq = 0;

  const today = viennaIsoDay(new Date());
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const monthAgo = new Date(Date.now() - 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenantA = await createE2eTenant(app, basePrisma, 'aut641-party-a');
    tenantB = await createE2eTenant(app, basePrisma, 'aut641-party-b');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function newCustomer(tenant: typeof tenantA, label: string) {
    seq += 1;
    return tenant.prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: label,
        last_name: `Synthetic${seq}`,
        email: `aut641-${seq}-${Date.now()}@example.com`,
      },
    });
  }

  async function newVehicle(tenant: typeof tenantA, customerId?: string) {
    seq += 1;
    return tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        vin: `AUT641${String(seq).padStart(11, '0')}`,
        customer_id: customerId ?? null,
      },
    });
  }

  const api = (tenant: typeof tenantA) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${tenant.authToken}`),
    post: (url: string) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${tenant.authToken}`),
    patch: (url: string) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${tenant.authToken}`),
  });

  async function vehicleContactOf(vehicleId: string) {
    return (
      await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicleId, tenant_id: tenantA.tenantId },
      })
    ).customer_id;
  }

  /** OWNER rows active today (half-open interval), not merely open-ended ones. */
  async function activeOwners(vehicleId: string) {
    const rows = await tenantA.prisma.vehicleParty.findMany({
      where: {
        tenant_id: tenantA.tenantId,
        vehicle_id: vehicleId,
        role: 'OWNER',
      },
    });
    const day = (value: Date | null) => value?.toISOString().slice(0, 10);
    return rows.filter(
      (row) =>
        (day(row.valid_from) ?? '') <= today &&
        (day(row.valid_to) ?? '9999-12-31') > today,
    );
  }

  describe('customer_id sync in both directions', () => {
    it('adding an OWNER updates Vehicle.customer_id; ending the owner never clears it', async () => {
      const [alice, vehicle] = [
        await newCustomer(tenantA, 'Alice'),
        await newVehicle(tenantA),
      ];

      const created = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);
      expect(created.body).toMatchObject({
        role: 'OWNER',
        source: 'MANUAL',
        is_active: true,
      });
      const afterAdd = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(afterAdd.customer_id).toBe(alice.id);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}/parties/${created.body.id}`)
        .send({ valid_to: today })
        .expect(200);
      const afterEnd = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(afterEnd.customer_id).toBe(alice.id);
    });

    it('PATCH customer_id ends the old OWNER and creates the new OWNER; null ends the OWNER only', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const bob = await newCustomer(tenantA, 'Bob');
      const vehicle = await newVehicle(tenantA);
      await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: bob.id })
        .expect(200);

      const afterChange = await api(tenantA)
        .get(`/api/vehicles/${vehicle.id}/parties`)
        .expect(200);
      const owners = afterChange.body.data.filter(
        (party: { role: string }) => party.role === 'OWNER',
      );
      expect(owners).toHaveLength(2);
      const aliceRow = owners.find(
        (party: { customer_id: string }) => party.customer_id === alice.id,
      );
      const bobRow = owners.find(
        (party: { customer_id: string }) => party.customer_id === bob.id,
      );
      expect(aliceRow).toMatchObject({ valid_to: today, is_active: false });
      expect(bobRow).toMatchObject({
        valid_from: today,
        valid_to: null,
        is_active: true,
        source: 'MANUAL',
      });
      const reloaded = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(reloaded.customer_id).toBe(bob.id);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: null })
        .expect(200);
      const cleared = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(cleared.customer_id).toBeNull();
      expect(await activeOwners(vehicle.id)).toHaveLength(0);
      const parties = await tenantA.prisma.vehicleParty.findMany({
        where: { tenant_id: tenantA.tenantId, vehicle_id: vehicle.id },
      });
      // Bob started today, so clearing the contact withdraws that same-day row; Alice's history stays.
      expect(parties).toHaveLength(1);
    });

    it('keeps one active OWNER and no future-dated OWNER across several same-day changes', async () => {
      const [alice, bob, carol, dave] = [
        await newCustomer(tenantA, 'Alice'),
        await newCustomer(tenantA, 'Bob'),
        await newCustomer(tenantA, 'Carol'),
        await newCustomer(tenantA, 'Dave'),
      ];
      const vehicle = await newVehicle(tenantA);
      await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);

      for (const customer of [bob, carol, dave]) {
        await api(tenantA)
          .patch(`/api/vehicles/${vehicle.id}`)
          .send({ customer_id: customer.id })
          .expect(200);
        const owners = await activeOwners(vehicle.id);
        expect(owners.map((owner) => owner.customer_id)).toEqual([customer.id]);
        expect(await vehicleContactOf(vehicle.id)).toBe(customer.id);
      }

      const rows = await tenantA.prisma.vehicleParty.findMany({
        where: { tenant_id: tenantA.tenantId, vehicle_id: vehicle.id },
      });
      // Alice (ended today) and one same-day OWNER; the intermediate ones were corrected in place.
      expect(rows).toHaveLength(2);
      expect(
        rows.every((row) => (row.valid_from?.toISOString().slice(0, 10) ?? '') <= today),
      ).toBe(true);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: null })
        .expect(200);
      expect(await activeOwners(vehicle.id)).toHaveLength(0);
      expect(await vehicleContactOf(vehicle.id)).toBeNull();
    });

    it('AUT-2651: a same-day owner change audits the previous and the new customer id, the user and the time', async () => {
      const [alice, bob] = [
        await newCustomer(tenantA, 'Alice'),
        await newCustomer(tenantA, 'Bob'),
      ];
      const vehicle = await newVehicle(tenantA);
      await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: today })
        .expect(201);
      const [aliceRow] = await activeOwners(vehicle.id);
      const startedAt = new Date();

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: bob.id, owner_valid_from: today })
        .expect(200);

      const rows = await tenantA.prisma.auditLog.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          entity_type: 'VehicleParty',
          entity_id: aliceRow.id,
          action: 'UPDATE',
        },
      });
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect((row.before as Record<string, unknown>).customer_id).toBe(alice.id);
      expect((row.after as Record<string, unknown>).customer_id).toBe(bob.id);
      expect(row.changed_fields).toContain('customer_id');
      expect(row.actor_user_id).toEqual(expect.any(String));
      expect(row.occurred_at.getTime()).toBeGreaterThanOrEqual(
        startedAt.getTime() - 1000,
      );
      // Ids only: no customer name is stored in the audit row.
      expect(JSON.stringify([row.before, row.after])).not.toContain('Synthetic');
    });

    it('does not invent a party when PATCH repeats the current customer', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const vehicle = await newVehicle(tenantA, alice.id);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: alice.id })
        .expect(200);

      expect(
        await tenantA.prisma.vehicleParty.count({
          where: { tenant_id: tenantA.tenantId, vehicle_id: vehicle.id },
        }),
      ).toBe(0);
    });

    it('starts the first OWNER when a vehicle is created with a customer', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const created = await api(tenantA)
        .post('/api/vehicles')
        .send({ make: 'Synthetic', model: 'Car', year: 2021, customer_id: alice.id })
        .expect(201);
      const parties = await tenantA.prisma.vehicleParty.findMany({
        where: { tenant_id: tenantA.tenantId, vehicle_id: created.body.id },
      });
      expect(parties).toHaveLength(1);
      expect(parties[0]).toMatchObject({
        customer_id: alice.id,
        role: 'OWNER',
        source: 'MANUAL',
        valid_to: null,
      });
      expect(await vehicleContactOf(created.body.id)).toBe(alice.id);
    });
  });

  describe('invariants', () => {
    it('rejects an overlapping OWNER with 409 and keeps history', async () => {
      const [alice, bob, vehicle] = [
        await newCustomer(tenantA, 'Alice'),
        await newCustomer(tenantA, 'Bob'),
        await newVehicle(tenantA),
      ];
      await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);

      const conflict = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: bob.id, role: 'OWNER' })
        .expect(409);
      expect(conflict.body.code).toBe('VEHICLE_PARTY_OVERLAP');
      expect(conflict.body.message).toContain('overlaps');

      const adjacent = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({
          customer_id: bob.id,
          role: 'PREVIOUS_OWNER',
          valid_to: yearAgo,
        })
        .expect(201);
      expect(adjacent.body.role).toBe('PREVIOUS_OWNER');
    });

    it('rejects PREVIOUS_OWNER without valid_to and a future-dated OWNER', async () => {
      const [alice, vehicle] = [
        await newCustomer(tenantA, 'Alice'),
        await newVehicle(tenantA),
      ];
      const missingEnd = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'PREVIOUS_OWNER' })
        .expect(422);
      expect(missingEnd.body.code).toBe('VEHICLE_PARTY_PREVIOUS_OWNER_END_REQUIRED');
      expect(missingEnd.body.message).toContain('PREVIOUS_OWNER requires valid_to');

      const future = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({
          customer_id: alice.id,
          role: 'OWNER',
          valid_from: '2999-01-01',
        })
        .expect(422);
      expect(future.body.code).toBe('VEHICLE_PARTY_FUTURE_START_UNSUPPORTED');
      expect(future.body.message).toContain('future valid_from');
    });

    it('suggests BILL_TO over LEASING, and never the owner or driver', async () => {
      const [owner, driver, leasing, payer, vehicle] = [
        await newCustomer(tenantA, 'Owner'),
        await newCustomer(tenantA, 'Driver'),
        await newCustomer(tenantA, 'Leasing'),
        await newCustomer(tenantA, 'Payer'),
        await newVehicle(tenantA),
      ];
      const add = (customer_id: string, role: string) =>
        api(tenantA)
          .post(`/api/vehicles/${vehicle.id}/parties`)
          .send({ customer_id, role, valid_from: monthAgo })
          .expect(201);

      await add(owner.id, 'OWNER');
      await add(driver.id, 'DRIVER');
      const none = await api(tenantA)
        .get(`/api/vehicles/${vehicle.id}/parties`)
        .expect(200);
      expect(none.body.suggested_bill_to).toBeNull();

      await add(leasing.id, 'LEASING');
      const leasingOnly = await api(tenantA)
        .get(`/api/vehicles/${vehicle.id}/parties`)
        .expect(200);
      expect(leasingOnly.body.suggested_bill_to).toMatchObject({
        customer_id: leasing.id,
        role: 'LEASING',
      });

      await add(payer.id, 'BILL_TO');
      const billTo = await api(tenantA)
        .get(`/api/vehicles/${vehicle.id}/parties`)
        .expect(200);
      expect(billTo.body.suggested_bill_to).toMatchObject({
        customer_id: payer.id,
        role: 'BILL_TO',
      });
    });
  });

  describe('row-lock concurrency', () => {
    it('two parallel OWNER adds leave exactly one active OWNER and a consistent customer_id', async () => {
      const [alice, bob, vehicle] = [
        await newCustomer(tenantA, 'Alice'),
        await newCustomer(tenantA, 'Bob'),
        await newVehicle(tenantA),
      ];

      const responses = await Promise.all(
        [alice, bob].map((customer) =>
          api(tenantA)
            .post(`/api/vehicles/${vehicle.id}/parties`)
            .send({ customer_id: customer.id, role: 'OWNER', valid_from: monthAgo }),
        ),
      );

      expect(responses.map((response) => response.status).sort()).toEqual([
        201, 409,
      ]);
      const owners = await activeOwners(vehicle.id);
      expect(owners).toHaveLength(1);
      const reloaded = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(reloaded.customer_id).toBe(owners[0].customer_id);
    });

    it('two parallel customer changes leave exactly one active OWNER and a consistent customer_id', async () => {
      const [alice, bob, carol, vehicle] = [
        await newCustomer(tenantA, 'Alice'),
        await newCustomer(tenantA, 'Bob'),
        await newCustomer(tenantA, 'Carol'),
        await newVehicle(tenantA),
      ];
      await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);

      const responses = await Promise.all(
        [bob, carol].map((customer) =>
          api(tenantA)
            .patch(`/api/vehicles/${vehicle.id}`)
            .send({ customer_id: customer.id }),
        ),
      );

      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      const owners = await activeOwners(vehicle.id);
      expect(owners).toHaveLength(1);
      const reloaded = await tenantA.prisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantA.tenantId },
      });
      expect(reloaded.customer_id).toBe(owners[0].customer_id);
    });
  });

  describe('database backstops', () => {
    it('rejects a second open-ended OWNER, BILL_TO or LEASING inserted directly', async () => {
      const [a, b, vehicle] = [
        await newCustomer(tenantA, 'A'),
        await newCustomer(tenantA, 'B'),
        await newVehicle(tenantA),
      ];
      for (const role of ['OWNER', 'BILL_TO', 'LEASING'] as const) {
        await tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicle.id,
            customer_id: a.id,
            role,
          },
        });
        await expect(
          tenantA.prisma.vehicleParty.create({
            data: {
              tenant_id: tenantA.tenantId,
              vehicle_id: vehicle.id,
              customer_id: b.id,
              role,
            },
          }),
        ).rejects.toMatchObject({ code: 'P2002' });
      }
    });

    it('allows several open-ended DRIVER rows and rejects an inverted interval', async () => {
      const [a, b, vehicle] = [
        await newCustomer(tenantA, 'A'),
        await newCustomer(tenantA, 'B'),
        await newVehicle(tenantA),
      ];
      for (const customer of [a, b]) {
        await tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicle.id,
            customer_id: customer.id,
            role: 'DRIVER',
          },
        });
      }
      await expect(
        tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicle.id,
            customer_id: a.id,
            role: 'INSURANCE',
            valid_from: new Date('2026-06-01'),
            valid_to: new Date('2026-01-01'),
          },
        }),
      ).rejects.toThrow(/vehicle_parties_valid_interval_check/);
    });

    it('rejects a duplicate (vehicle, type, external_ref) notice but allows the same ref on another vehicle', async () => {
      const [v1, v2] = [await newVehicle(tenantA), await newVehicle(tenantA)];
      const notice = (vehicleId: string) =>
        tenantA.prisma.vehicleNotice.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleId,
            type: 'SERVICE_DUE',
            title: 'Service',
            external_ref: 'SERVICE-001',
          },
        });
      await notice(v1.id);
      await expect(notice(v1.id)).rejects.toMatchObject({ code: 'P2002' });
      await expect(notice(v2.id)).resolves.toBeDefined();
    });
  });

  describe('tenant isolation', () => {
    it('rejects parties and notices that point at another tenant', async () => {
      const [customerA, vehicleA] = [
        await newCustomer(tenantA, 'A'),
        await newVehicle(tenantA),
      ];
      const [customerB, vehicleB] = [
        await newCustomer(tenantB, 'B'),
        await newVehicle(tenantB),
      ];

      await expect(
        tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleB.id,
            customer_id: customerA.id,
            role: 'DRIVER',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleA.id,
            customer_id: customerB.id,
            role: 'DRIVER',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        tenantA.prisma.vehicleNotice.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleB.id,
            type: 'REMARK',
            title: 'Cross tenant',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });

    it('rejects a notice resolved by another tenant workshop order', async () => {
      const vehicleA = await newVehicle(tenantA);
      const vehicleB = await newVehicle(tenantB);
      const siteB = await tenantB.prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantB.tenantId },
      });
      const orderB = await tenantB.prisma.workshopOrder.create({
        data: {
          tenant_id: tenantB.tenantId,
          site_id: siteB.id,
          vehicle_id: vehicleB.id,
          order_number: `AUT641-WO-${Date.now()}`,
          odometer: 1,
          fuel_level: 50,
        },
      });

      await expect(
        tenantA.prisma.vehicleNotice.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleA.id,
            type: 'REMARK',
            title: 'Cross tenant order',
            resolved_workshop_order_id: orderB.id,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });

    it("hides another tenant's vehicle parties", async () => {
      const vehicleB = await newVehicle(tenantB);
      await api(tenantA)
        .get(`/api/vehicles/${vehicleB.id}/parties`)
        .expect(404);
      const customerA = await newCustomer(tenantA, 'A');
      await api(tenantA)
        .post(`/api/vehicles/${vehicleB.id}/parties`)
        .send({ customer_id: customerA.id, role: 'DRIVER' })
        .expect(404);
    });

    it("rejects a party for another tenant's customer through the API", async () => {
      const vehicleA = await newVehicle(tenantA);
      const customerB = await newCustomer(tenantB, 'B');
      await api(tenantA)
        .post(`/api/vehicles/${vehicleA.id}/parties`)
        .send({ customer_id: customerB.id, role: 'DRIVER' })
        .expect(404);
    });
  });

  describe('legacy vehicle: customer_id without an OWNER row (AUT-1752)', () => {
    const backfillSql = readFileSync(
      new URL(
        '../prisma/migrations/20261206140000_aut1752_backfill_owner_parties/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );

    it('an owner change keeps the previous customer as ended owner in the history and on the customer', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const bob = await newCustomer(tenantA, 'Bob');
      const vehicle = await newVehicle(tenantA, alice.id);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: bob.id })
        .expect(200);

      const parties = await api(tenantA)
        .get(`/api/vehicles/${vehicle.id}/parties`)
        .expect(200);
      const owners = parties.body.data.filter(
        (party: { role: string }) => party.role === 'OWNER',
      );
      expect(owners).toHaveLength(2);
      expect(
        owners.find(
          (party: { customer_id: string }) => party.customer_id === alice.id,
        ),
      ).toMatchObject({ valid_from: null, valid_to: today, is_active: false });
      expect(
        owners.find(
          (party: { customer_id: string }) => party.customer_id === bob.id,
        ),
      ).toMatchObject({ valid_to: null, is_active: true });

      const aliceDetail = await api(tenantA)
        .get(`/api/customers/${alice.id}`)
        .expect(200);
      expect(aliceDetail.body.vehicle_parties).toEqual([
        expect.objectContaining({
          role: 'OWNER',
          is_active: false,
          valid_to: today,
          vehicle: expect.objectContaining({ id: vehicle.id }),
        }),
      ]);
    });

    it('keeps the legacy contact after earlier PREVIOUS_OWNER history, starting where it ends', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const bob = await newCustomer(tenantA, 'Bob');
      const older = await newCustomer(tenantA, 'Older');
      const vehicle = await newVehicle(tenantA, alice.id);
      await tenantA.prisma.vehicleParty.create({
        data: {
          tenant_id: tenantA.tenantId,
          vehicle_id: vehicle.id,
          customer_id: older.id,
          role: 'PREVIOUS_OWNER',
          valid_from: new Date(`${yearAgo}T00:00:00.000Z`),
          valid_to: new Date(`${monthAgo}T00:00:00.000Z`),
          source: 'LEGACY_IMPORT',
        },
      });

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: bob.id })
        .expect(200);

      const rows = await tenantA.prisma.vehicleParty.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          vehicle_id: vehicle.id,
          customer_id: alice.id,
        },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.valid_from?.toISOString().slice(0, 10)).toBe(monthAgo);
      expect(rows[0]?.valid_to?.toISOString().slice(0, 10)).toBe(today);
    });

    it('an explicitly ended owner who is still the main contact gets no second period on the next change', async () => {
      const alice = await newCustomer(tenantA, 'Alice');
      const bob = await newCustomer(tenantA, 'Bob');
      const vehicle = await newVehicle(tenantA);
      const created = await api(tenantA)
        .post(`/api/vehicles/${vehicle.id}/parties`)
        .send({ customer_id: alice.id, role: 'OWNER', valid_from: yearAgo })
        .expect(201);
      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}/parties/${created.body.id}`)
        .send({ valid_to: monthAgo })
        .expect(200);

      await api(tenantA)
        .patch(`/api/vehicles/${vehicle.id}`)
        .send({ customer_id: bob.id })
        .expect(200);

      const aliceRows = await tenantA.prisma.vehicleParty.findMany({
        where: {
          tenant_id: tenantA.tenantId,
          vehicle_id: vehicle.id,
          customer_id: alice.id,
        },
      });
      expect(aliceRows).toHaveLength(1);
      expect(aliceRows[0]?.valid_to?.toISOString().slice(0, 10)).toBe(monthAgo);
    });

    it('the backfill adds an open OWNER per tenant only to vehicles without owner history', async () => {
      const aliceA = await newCustomer(tenantA, 'AliceA');
      const aliceB = await newCustomer(tenantB, 'AliceB');
      const olderA = await newCustomer(tenantA, 'OlderA');
      const bare = await newVehicle(tenantA, aliceA.id);
      const bareOtherTenant = await newVehicle(tenantB, aliceB.id);
      const withoutContact = await newVehicle(tenantA);
      const withPrevious = await newVehicle(tenantA, aliceA.id);
      const withEndedOwner = await newVehicle(tenantA, aliceA.id);
      const withFutureEnd = await newVehicle(tenantA, aliceA.id);
      const withOwner = await newVehicle(tenantA);
      const addRow = (
        vehicleId: string,
        role: 'OWNER' | 'PREVIOUS_OWNER',
        validTo: string | null,
      ) =>
        tenantA.prisma.vehicleParty.create({
          data: {
            tenant_id: tenantA.tenantId,
            vehicle_id: vehicleId,
            customer_id: olderA.id,
            role,
            valid_from: new Date(`${yearAgo}T00:00:00.000Z`),
            valid_to: validTo ? new Date(`${validTo}T00:00:00.000Z`) : null,
          },
        });
      await addRow(withPrevious.id, 'PREVIOUS_OWNER', monthAgo);
      await addRow(withEndedOwner.id, 'OWNER', monthAgo);
      const future = new Date(Date.now() + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await addRow(withFutureEnd.id, 'OWNER', future);
      await addRow(withOwner.id, 'OWNER', null);

      // Scoped to this suite's tenants so parallel suites on the shared database are not touched.
      const scoped = backfillSql.replace(
        'WHERE v."customer_id" IS NOT NULL',
        `WHERE v."tenant_id" IN ('${tenantA.tenantId}', '${tenantB.tenantId}') AND v."customer_id" IS NOT NULL`,
      );
      expect(scoped).not.toBe(backfillSql);
      await basePrisma.$executeRawUnsafe(scoped);

      const created = async (
        prisma: typeof tenantA.prisma,
        tenantId: string,
        vehicleId: string,
      ) =>
        prisma.vehicleParty.findMany({
          where: { tenant_id: tenantId, vehicle_id: vehicleId },
        });
      const bareRows = await created(tenantA.prisma, tenantA.tenantId, bare.id);
      expect(bareRows).toEqual([
        expect.objectContaining({
          tenant_id: tenantA.tenantId,
          customer_id: aliceA.id,
          role: 'OWNER',
          valid_from: null,
          valid_to: null,
          source: 'LEGACY_IMPORT',
        }),
      ]);
      expect(
        await created(tenantB.prisma, tenantB.tenantId, bareOtherTenant.id),
      ).toEqual([
        expect.objectContaining({
          tenant_id: tenantB.tenantId,
          customer_id: aliceB.id,
        }),
      ]);
      expect(
        await created(tenantA.prisma, tenantA.tenantId, withoutContact.id),
      ).toHaveLength(0);
      for (const untouched of [
        withPrevious,
        withEndedOwner,
        withFutureEnd,
        withOwner,
      ]) {
        expect(
          await created(tenantA.prisma, tenantA.tenantId, untouched.id),
        ).toHaveLength(1);
      }
    });
  });

  describe('payer on a change of holder (AUT-4697)', () => {
    async function employerCar() {
      const a = await newCustomer(tenantA, 'CustomerA');
      const employer = await newCustomer(tenantA, 'Employer');
      const vehicle = await newVehicle(tenantA);
      const url = `/api/vehicles/${vehicle.id}`;
      await api(tenantA)
        .patch(url)
        .send({ customer_id: a.id, owner_valid_from: yearAgo })
        .expect(200);
      const party = await api(tenantA)
        .post(`${url}/parties`)
        .send({
          customer_id: employer.id,
          role: 'BILL_TO',
          valid_from: yearAgo,
        })
        .expect(201);
      return { vehicle, url, a, employer, partyId: party.body.id as string };
    }

    const parties = async (url: string) =>
      (await api(tenantA).get(`${url}/parties`).expect(200)).body as {
        data: Array<{
          id: string;
          role: string;
          customer_id: string;
          valid_to: string | null;
          is_active: boolean;
        }>;
        suggested_bill_to: { customer_id: string } | null;
      };

    it('WHEN the car goes to B, into stock and to C THEN neither has a separate payer and history keeps the employer', async () => {
      const car = await employerCar();
      const b = await newCustomer(tenantA, 'CustomerB');
      const c = await newCustomer(tenantA, 'CustomerC');

      await api(tenantA).patch(car.url).send({ customer_id: b.id }).expect(200);
      expect((await parties(car.url)).suggested_bill_to).toBeNull();
      await api(tenantA).patch(car.url).send({ customer_id: null }).expect(200);
      await api(tenantA).patch(car.url).send({ customer_id: c.id }).expect(200);

      const after = await parties(car.url);
      expect(after.suggested_bill_to).toBeNull();
      expect(after.data.find((row) => row.id === car.partyId)).toMatchObject({
        customer_id: car.employer.id,
        valid_to: today,
        is_active: false,
      });
    });

    it('WHEN the payer is kept THEN it stays the payer of the new owner', async () => {
      const car = await employerCar();
      const b = await newCustomer(tenantA, 'CustomerB');

      await api(tenantA)
        .patch(car.url)
        .send({ customer_id: b.id, keep_party_ids: [car.partyId] })
        .expect(200);

      expect((await parties(car.url)).suggested_bill_to).toMatchObject({
        customer_id: car.employer.id,
      });
    });

    it('WHEN an existing car has a payer older than its owner THEN it is listed and can be ended', async () => {
      const car = await employerCar();
      const b = await newCustomer(tenantA, 'CustomerB');
      // As stored before AUT-4697: the owner changed, the payer did not.
      await tenantA.prisma.vehicleParty.updateMany({
        where: {
          tenant_id: tenantA.tenantId,
          vehicle_id: car.vehicle.id,
          role: 'OWNER',
        },
        data: {
          customer_id: b.id,
          valid_from: new Date(`${monthAgo}T00:00:00.000Z`),
        },
      });
      const listed = async (tenant: typeof tenantA) =>
        (
          await api(tenant).get('/api/vehicle-old-payers').expect(200)
        ).body.data.map((row: { party_id: string }) => row.party_id);
      expect(await listed(tenantA)).toContain(car.partyId);
      expect(await listed(tenantB)).not.toContain(car.partyId);

      const foreign = await api(tenantB)
        .post('/api/vehicle-old-payers/end')
        .send({ party_ids: [car.partyId] })
        .expect(201);
      expect(foreign.body).toEqual({ ended: 0 });
      const done = await api(tenantA)
        .post('/api/vehicle-old-payers/end')
        .send({ party_ids: [car.partyId] })
        .expect(201);

      expect(done.body).toEqual({ ended: 1 });
      expect(await listed(tenantA)).not.toContain(car.partyId);
      expect(
        (await parties(car.url)).data.find((row) => row.id === car.partyId),
      ).toMatchObject({ valid_to: monthAgo });
    });
  });
});
