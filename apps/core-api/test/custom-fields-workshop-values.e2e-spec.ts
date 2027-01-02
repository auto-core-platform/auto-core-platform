import { INestApplication } from '@nestjs/common';
import {
  CustomFieldEntity,
  CustomFieldType,
  ImportRowAction,
  VehiclePartyRole,
  VehicleRecordSource,
  WorkshopOrderStatus,
} from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { restoreUpdatedEntity } from '../src/import/import-undo-writer.js';
import { applyVehicleImportRow } from '../src/import/vehicle-import-apply.row.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  addPartyInTx,
  partyWriteContext,
  setOwnerInTx,
  updatePartyBoundsInTx,
} from '../src/vehicle/vehicle-party.writer.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ORDER_FIELDS = [
  { key: 'auftrag_text', type: CustomFieldType.TEXT },
  { key: 'auftrag_zahl', type: CustomFieldType.NUMBER },
  { key: 'auftrag_datum', type: CustomFieldType.DATE },
  { key: 'auftrag_ja', type: CustomFieldType.BOOLEAN },
  {
    key: 'auftrag_wahl',
    type: CustomFieldType.SELECT,
    options: ['Gold', 'Silber'],
  },
] as const;

describe('Custom field values on workshop orders and change of owner (e2e, AUT-4283)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let sequence = 0;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const unique = () => `${Date.now()}-${++sequence}`;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'aut4283');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(authService, tenant);
    siteId = (await prisma.site.findFirstOrThrow({ select: { id: true } })).id;
    await basePrisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { custom_fields_enabled: true },
    });
    for (const [position, field] of ORDER_FIELDS.entries()) {
      await define(CustomFieldEntity.WORKSHOP_ORDER, field.key, {
        type: field.type,
        options: 'options' in field ? [...field.options] : undefined,
        position,
      });
    }
    await define(CustomFieldEntity.VEHICLE, 'flottennummer', { print: true });
    await define(CustomFieldEntity.VEHICLE, 'stellplatz', {});
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  function define(
    entity: CustomFieldEntity,
    key: string,
    extra: {
      type?: CustomFieldType;
      options?: string[];
      position?: number;
      print?: boolean;
      archived?: boolean;
    },
  ) {
    return prisma.customFieldDefinition.create({
      data: {
        tenant_id: tenant.tenantId,
        entity,
        key,
        label: key,
        type: extra.type ?? CustomFieldType.TEXT,
        options: extra.options,
        sort_order: extra.position ?? 0,
        purpose: 'Test',
        print_on_invoice: extra.print ?? false,
        archived: extra.archived ?? false,
      },
    });
  }

  function createCustomer(name: string) {
    return prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: name,
        last_name: 'Testperson',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
  }

  /** A vehicle whose owner the party writer set, holding one printable and one other value. */
  async function createOwnedVehicle(customerId: string) {
    const created = await api()
      .post('/api/vehicles')
      .set(auth())
      .send({
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate: `W-${unique().slice(-6)}`,
        custom_fields: { flottennummer: 'FL-1', stellplatz: 'B4' },
      })
      .expect(201);
    return created.body.id as string;
  }

  async function createOrder(
    extra: { customerId?: string; custom_fields?: object } = {},
  ) {
    const customerId = extra.customerId ?? (await createCustomer('Order')).id;
    const vehicleId = await createOwnedVehicle(customerId);
    const res = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId,
        odometer: 12000,
        fuelLevel: 50,
        reportedIssue: 'Bremsen quietschen',
        custom_fields: extra.custom_fields,
      })
      .expect(201);
    return { id: res.body.id as string, vehicleId, customerId, body: res.body };
  }

  const patchOrder = (id: string, body: object) =>
    api().patch(`/api/workshop/orders/${id}`).set(auth()).send(body);
  const readOrder = (id: string) =>
    api().get(`/api/workshop/orders/${id}`).set(auth());

  const storedOrder = (id: string) =>
    prisma.workshopOrder.findFirstOrThrow({
      where: { id },
      select: {
        custom_fields: true,
        reported_issue: true,
        vehicle_owner_change_count: true,
      },
    });
  const storedVehicle = (id: string) =>
    prisma.vehicle.findFirstOrThrow({
      where: { id },
      select: {
        custom_fields: true,
        owner_change_count: true,
        customer_id: true,
      },
    });
  const auditRowsOf = (entityId: string) =>
    prisma.auditLog.findMany({ where: { entity_id: entityId } });

  it('CF02: WHEN a user switches away from the site of an order THEN read and update are denied and no value is shown', async () => {
    const order = await createOrder({
      custom_fields: { auftrag_text: 'Geheim-A1' },
    });
    const legalEntity = await prisma.legalEntity.findFirstOrThrow();
    const other = await runWithTenantContext(tenant.tenantId, () =>
      app.get(SiteService).createSite({
        legalEntityId: legalEntity.id,
        code: 'WEST',
        name: 'West',
      }),
    );
    const user = await basePrisma.user.findFirstOrThrow({
      where: { email: tenant.email },
    });
    await runWithTenantContext(tenant.tenantId, () =>
      app.get(SiteService).addSiteMembership(other.id, { userId: user.id }),
    );
    await api()
      .patch('/api/me/active-site')
      .set(auth())
      .send({ siteId: other.id })
      .expect(200);

    const read = await readOrder(order.id).expect(404);
    const write = await patchOrder(order.id, {
      custom_fields: { auftrag_text: 'Überschrieben' },
    }).expect(404);

    expect(JSON.stringify([read.body, write.body])).not.toContain('Geheim-A1');
    expect((await storedOrder(order.id)).custom_fields).toEqual({
      auftrag_text: 'Geheim-A1',
    });
  });

  it('CF05: WHEN a save holds an unknown or archived key, a wrong type, 501 characters or an invalid option THEN the whole save fails', async () => {
    await define(CustomFieldEntity.WORKSHOP_ORDER, 'alt', { archived: true });
    const order = await createOrder({
      custom_fields: { auftrag_text: 'bleibt' },
    });

    for (const bad of [
      { unbekannt: 'x' },
      { alt: 'x' },
      { auftrag_zahl: 'zwölf' },
      { auftrag_text: 'x'.repeat(501) },
      { auftrag_wahl: 'Bronze' },
    ]) {
      await patchOrder(order.id, {
        reportedIssue: 'Neu',
        custom_fields: { auftrag_ja: true, ...bad },
      }).expect(422);
    }

    expect(await storedOrder(order.id)).toMatchObject({
      custom_fields: { auftrag_text: 'bleibt' },
      reported_issue: 'Bremsen quietschen',
    });
    const vehicleId = await createOwnedVehicle(order.customerId);
    await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId: order.customerId,
        vehicleId,
        odometer: 1,
        fuelLevel: 50,
        reportedIssue: 'x',
        custom_fields: { unbekannt: 'x' },
      })
      .expect(422);
    expect(
      await prisma.workshopOrder.count({ where: { vehicle_id: vehicleId } }),
    ).toBe(0);
  });

  it('CF06: WHEN an order is saved with one value of each type, including zero and false THEN the same values are read back', async () => {
    const values = {
      auftrag_text: 'Flotte 7',
      auftrag_zahl: 0,
      auftrag_datum: new Date().toISOString().slice(0, 10),
      auftrag_ja: false,
      auftrag_wahl: 'Silber',
    };
    const order = await createOrder({ custom_fields: values });
    expect(order.body.custom_fields).toEqual(values);
    expect((await readOrder(order.id).expect(200)).body.custom_fields).toEqual(
      values,
    );

    const other = await createOrder();
    const patched = await patchOrder(other.id, {
      custom_fields: values,
    }).expect(200);
    expect(patched.body.custom_fields).toEqual(values);
    expect((await storedOrder(other.id)).custom_fields).toEqual(values);
    // Lists carry no values.
    const list = await api()
      .get('/api/workshop/orders')
      .set(auth())
      .expect(200);
    expect(JSON.stringify(list.body)).not.toContain('Flotte 7');
  });

  it('CF06: WHEN the intake of an appointment overwrites a value and is taken back THEN the values of the appointment return', async () => {
    const customer = await createCustomer('Termin');
    const vehicleId = await createOwnedVehicle(customer.id);
    const start = new Date(Date.now() + 2 * 86_400_000);
    const appointment = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicleId,
        order_number: `AUT4283-${unique()}`,
        status: WorkshopOrderStatus.SCHEDULED,
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + 3_600_000),
        custom_fields: { auftrag_text: 'A', auftrag_zahl: 7 },
      },
    });

    await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId: customer.id,
        vehicleId,
        scheduledOrderId: appointment.id,
        odometer: 12000,
        fuelLevel: 50,
        reportedIssue: 'Bremsen quietschen',
        custom_fields: { auftrag_text: 'B' },
      })
      .expect(201);
    expect((await storedOrder(appointment.id)).custom_fields).toEqual({
      auftrag_text: 'B',
      auftrag_zahl: 7,
    });

    await api()
      .post(`/api/workshop/orders/${appointment.id}/intake-undo`)
      .set(auth())
      .send({})
      .expect(200);

    expect((await storedOrder(appointment.id)).custom_fields).toEqual({
      auftrag_text: 'A',
      auftrag_zahl: 7,
    });
  });

  it('CF07: WHEN two users change different fields of one order at the same time and one clears a third THEN both changes stay and only the cleared field is empty', async () => {
    const order = await createOrder({
      custom_fields: { auftrag_text: 'A', auftrag_zahl: 1, auftrag_ja: true },
    });

    await Promise.all([
      patchOrder(order.id, {
        custom_fields: { auftrag_text: 'B' },
        expectedCustomFields: { auftrag_text: 'A' },
      }).expect(200),
      patchOrder(order.id, {
        custom_fields: { auftrag_zahl: 2, auftrag_ja: null },
        expectedCustomFields: { auftrag_zahl: 1, auftrag_ja: true },
      }).expect(200),
    ]);
    expect((await storedOrder(order.id)).custom_fields).toEqual({
      auftrag_text: 'B',
      auftrag_zahl: 2,
    });

    const stale = await patchOrder(order.id, {
      custom_fields: { auftrag_text: 'C' },
      expectedCustomFields: { auftrag_text: 'A' },
    }).expect(409);
    expect(stale.body.code).toBe('WORKSHOP_ORDER_FIELD_STALE');
    expect((await storedOrder(order.id)).custom_fields).toMatchObject({
      auftrag_text: 'B',
    });

    // The same check for vehicles.
    const vehicleStale = await api()
      .patch(`/api/vehicles/${order.vehicleId}`)
      .set(auth())
      .send({
        custom_fields: { stellplatz: 'C1' },
        expected_values: { custom_fields: { stellplatz: 'A0' } },
      })
      .expect(409);
    expect(vehicleStale.body.code).toBe('VEHICLE_FIELD_CONFLICT');
    await api()
      .patch(`/api/vehicles/${order.vehicleId}`)
      .set(auth())
      .send({
        custom_fields: { stellplatz: 'C1' },
        expected_values: { custom_fields: { stellplatz: 'B4' } },
      })
      .expect(200);
  });

  it('CF16: WHEN a public API client reads a record THEN it contains no custom fields', async () => {
    const order = await createOrder({
      custom_fields: { auftrag_text: 'Nur-intern' },
    });
    await prisma.customer.updateMany({
      where: { id: order.customerId },
      data: { custom_fields: { kunde: 'Nur-intern' } },
    });
    const key = await api()
      .post('/api/tenant-api-keys')
      .set(auth())
      .send({
        name: 'cf16',
        scopes: ['vehicles:read', 'workshop-orders:read', 'customers:read'],
      })
      .expect(201);

    for (const path of [
      '/api/public/v1/workshop-orders',
      `/api/public/v1/workshop-orders/${order.id}`,
      '/api/public/v1/vehicles',
      `/api/public/v1/vehicles/${order.vehicleId}`,
      '/api/public/v1/customers',
      `/api/public/v1/customers/${order.customerId}`,
    ]) {
      const res = await api()
        .get(path)
        .set('Authorization', `Bearer ${key.body.token}`)
        .expect(200);
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('custom_fields');
      expect(body).not.toContain('Nur-intern');
      expect(body).not.toContain('FL-1');
    }

    // Order rows nested in other records, which span all sites, hold none either.
    const nested = await api()
      .get(`/api/vehicles/${order.vehicleId}`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(nested.body.workshop_orders)).not.toContain(
      'Nur-intern',
    );
  });

  it('CF23: WHEN a save with only custom fields violates a rule of the order THEN the error of that rule is returned and nothing changes', async () => {
    const order = await createOrder({
      custom_fields: { auftrag_text: 'vorher' },
    });
    for (const [status, code] of [
      [WorkshopOrderStatus.CANCELLED, 'WORKSHOP_ORDER_CANCELLED'],
      [WorkshopOrderStatus.INVOICED, 'WORKSHOP_ORDER_ALREADY_INVOICED'],
    ] as const) {
      await prisma.workshopOrder.updateMany({
        where: { id: order.id },
        data: { status },
      });
      const res = await patchOrder(order.id, {
        custom_fields: { auftrag_text: 'nachher' },
      });
      expect(res.body.code).toBe(code);
    }
    expect((await storedOrder(order.id)).custom_fields).toEqual({
      auftrag_text: 'vorher',
    });

    await prisma.workshopOrder.updateMany({
      where: { id: order.id },
      data: { status: WorkshopOrderStatus.INTAKE },
    });
    const moved = await patchOrder(order.id, {
      custom_fields: { auftrag_text: 'nachher' },
      scheduledStartAt: new Date(Date.now() + 86_400_000).toISOString(),
    }).expect(400);
    expect(moved.body.code).toBe('WORKSHOP_ORDER_CUSTOM_FIELDS_SEPARATE');
  });

  describe('CF36: a printable value when the vehicle gets a new owner', () => {
    const tx = <T>(run: (client: PrismaService) => Promise<T>) =>
      runWithTenantContext(tenant.tenantId, () =>
        basePrisma.$transaction((client) => run(client as PrismaService)),
      );

    async function expectCleared(vehicleId: string) {
      const vehicle = await storedVehicle(vehicleId);
      expect(vehicle.custom_fields).toEqual({ stellplatz: 'B4' });
      expect(vehicle.owner_change_count).toBe(1);
      const entry = (await auditRowsOf(vehicleId)).find(
        (row) => row.source === 'vehicle.owner_change',
      );
      expect(entry?.changed_fields).toEqual(['custom_fields.flottennummer']);
      expect(JSON.stringify(await auditRowsOf(vehicleId))).not.toContain(
        'FL-1',
      );
    }

    it.each([
      [
        'the vehicle PATCH',
        (vehicleId: string, next: string) =>
          api()
            .patch(`/api/vehicles/${vehicleId}`)
            .set(auth())
            .send({ customer_id: next })
            .expect(200),
      ],
      [
        'removing the owner',
        (vehicleId: string) =>
          api()
            .patch(`/api/vehicles/${vehicleId}`)
            .set(auth())
            .send({ customer_id: null })
            .expect(200),
      ],
      [
        'the party writer (intake, sale, purchase, import, agent)',
        (vehicleId: string, next: string) =>
          tx((client) =>
            setOwnerInTx(
              client,
              partyWriteContext(tenant.tenantId),
              vehicleId,
              next,
              VehicleRecordSource.MANUAL,
            ),
          ),
      ],
      [
        'the undo of a vehicle import',
        (vehicleId: string, next: string) =>
          tx((client) =>
            restoreUpdatedEntity(
              client,
              tenant.tenantId,
              'VEHICLE',
              vehicleId,
              {
                customer_id: next,
              },
            ),
          ),
      ],
    ])('is cleared by %s', async (_way, change) => {
      const first = await createCustomer('Erst');
      const next = await createCustomer('Neu');
      const vehicleId = await createOwnedVehicle(first.id);

      const answer = (await change(vehicleId, next.id)) as {
        body?: { cleared_custom_fields?: unknown };
      };

      await expectCleared(vehicleId);
      // AUT-4284: the PATCH names the cleared field, so the page can say it.
      if (answer?.body) {
        expect(answer.body.cleared_custom_fields).toEqual([
          expect.objectContaining({ key: 'flottennummer' }),
        ]);
      }
    });

    it('is cleared when a party is added or its period changes on a vehicle with a contact but no owner row', async () => {
      const first = await createCustomer('Erst');
      const next = await createCustomer('Neu');
      const added = await createOwnedVehicle(first.id);
      await prisma.vehicleParty.deleteMany({ where: { vehicle_id: added } });
      await tx((client) =>
        addPartyInTx(client, partyWriteContext(tenant.tenantId), added, {
          customer_id: next.id,
          role: VehiclePartyRole.OWNER,
          valid_from: null,
          valid_to: null,
          notes: null,
          source: VehicleRecordSource.MANUAL,
        }),
      );
      await expectCleared(added);

      const changed = await createOwnedVehicle(first.id);
      await prisma.vehicleParty.deleteMany({ where: { vehicle_id: changed } });
      const party = await prisma.vehicleParty.create({
        data: {
          tenant_id: tenant.tenantId,
          vehicle_id: changed,
          customer_id: next.id,
          role: VehiclePartyRole.OWNER,
          source: VehicleRecordSource.MANUAL,
        },
      });
      await tx((client) =>
        updatePartyBoundsInTx(
          client,
          partyWriteContext(tenant.tenantId),
          changed,
          party.id,
          { valid_from: null, valid_to: null, notes: 'geprüft' },
        ),
      );
      await expectCleared(changed);
    });

    it('keeps a new value sent with the new owner, and every value of a first owner, a repeated owner, a payer or a merge', async () => {
      const first = await createCustomer('Erst');
      const next = await createCustomer('Neu');
      const vehicleId = await createOwnedVehicle(first.id);
      // Creating with the first owner kept the values.
      expect(await storedVehicle(vehicleId)).toMatchObject({
        custom_fields: { flottennummer: 'FL-1', stellplatz: 'B4' },
        owner_change_count: 0,
      });

      await api()
        .patch(`/api/vehicles/${vehicleId}`)
        .set(auth())
        .send({ customer_id: first.id })
        .expect(200);
      await api()
        .post(`/api/vehicles/${vehicleId}/parties`)
        .set(auth())
        .send({ customer_id: next.id, role: 'BILL_TO' })
        .expect(201);
      expect((await storedVehicle(vehicleId)).owner_change_count).toBe(0);

      await api()
        .patch(`/api/vehicles/${vehicleId}`)
        .set(auth())
        .send({
          customer_id: next.id,
          custom_fields: { flottennummer: 'FL-2' },
        })
        .expect(200);
      expect(await storedVehicle(vehicleId)).toMatchObject({
        custom_fields: { flottennummer: 'FL-2', stellplatz: 'B4' },
        owner_change_count: 1,
      });

      const target = await createCustomer('Ziel');
      await api()
        .post(`/api/customers/${next.id}/merge`)
        .set(auth())
        .send({ targetCustomerId: target.id })
        .expect(200);
      expect(await storedVehicle(vehicleId)).toMatchObject({
        customer_id: target.id,
        custom_fields: { flottennummer: 'FL-2', stellplatz: 'B4' },
        owner_change_count: 1,
      });
    });

    it('keeps the value of a vehicle imported with its first owner', async () => {
      const owner = await createCustomer('Import');
      const job = await prisma.importJob.create({
        data: {
          tenant_id: tenant.tenantId,
          source_system: 'legacy-dms',
          entity_type: 'VEHICLE',
          file_name: 'vehicles.csv',
          file_sha256: 'aut4283',
          mapping_json: {},
          options_json: {},
          status: 'APPLYING',
          totals_json: {},
          created_by: tenant.firebaseUid,
          rows: {
            create: {
              tenant_id: tenant.tenantId,
              row_no: 1,
              action: ImportRowAction.CREATE,
              external_id: 'V-1',
              normalized_json: {},
              errors_json: [],
            },
          },
        },
      });

      await tx((client) =>
        applyVehicleImportRow(
          client,
          {
            tenantId: tenant.tenantId,
            job,
            actorUserId: tenant.firebaseUid,
            audit: { writeEntityAudit: async () => {} } as never,
          },
          {
            row_no: 1,
            action: ImportRowAction.CREATE,
            entity_id: null,
            external_id: 'V-1',
            normalized_json: {
              make: 'VW',
              model: 'Golf',
              year: 2022,
              customer_id: owner.id,
              custom_fields: { flottennummer: 'FL-9' },
            },
          },
        ),
      );

      const vehicle = await prisma.vehicle.findFirstOrThrow({
        where: { customer_id: owner.id },
        select: { custom_fields: true, owner_change_count: true },
      });
      expect(vehicle).toEqual({
        custom_fields: { flottennummer: 'FL-9' },
        owner_change_count: 0,
      });
    });

    it('stores the count of the moment on the order when its vehicle is set', async () => {
      const first = await createCustomer('Erst');
      const next = await createCustomer('Neu');
      const order = await createOrder({ customerId: first.id });
      expect((await storedOrder(order.id)).vehicle_owner_change_count).toBe(0);

      const moved = await createOwnedVehicle(first.id);
      await api()
        .patch(`/api/vehicles/${moved}`)
        .set(auth())
        .send({ customer_id: next.id })
        .expect(200);
      await patchOrder(order.id, { vehicleId: moved }).expect(200);

      expect((await storedOrder(order.id)).vehicle_owner_change_count).toBe(1);
    });
  });

  it('CF38: WHEN a customer with filled order fields asks for access and then for erasure THEN the report holds the values, and afterwards the orders, the audit log hold none', async () => {
    const order = await createOrder({
      custom_fields: { auftrag_text: 'Ausweis-77' },
    });
    await patchOrder(order.id, {
      custom_fields: { auftrag_wahl: 'Gold' },
    }).expect(200);
    await prisma.workshopOrder.updateMany({
      where: { id: order.id },
      data: { status: WorkshopOrderStatus.CANCELLED },
    });
    const site = await prisma.site.findFirstOrThrow({ where: { id: siteId } });
    const issued = await prisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        legal_entity_id: site.legal_entity_id,
        customer_id: order.customerId,
        status: 'PAID',
        invoice_number: `RE-4283-${unique()}`,
        due_date: new Date(),
        total_net: 100,
        total_tax: 20,
        total_gross: 120,
      },
    });
    await prisma.payment.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        legal_entity_id: site.legal_entity_id,
        invoice_id: issued.id,
        status: 'SETTLED',
        amount: 120,
        method: 'CASH',
        currency: 'EUR',
        idempotency_key: `4283-${unique()}`,
        request_hash: '4283',
      },
    });

    const report = await api()
      .get(`/api/customers/${order.customerId}/art15-export`)
      .set(auth())
      .expect(200);
    expect(report.body.workshop_orders[0].custom_fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'auftrag_text',
          value: 'Ausweis-77',
          label: 'auftrag_text',
        }),
        expect.objectContaining({ key: 'auftrag_wahl', value: 'Gold' }),
      ]),
    );

    await api()
      .post(`/api/customers/${order.customerId}/erase`)
      .set(auth())
      .expect(201);

    expect((await storedOrder(order.id)).custom_fields).toEqual({});
    const log = JSON.stringify(await prisma.auditLog.findMany());
    expect(log).not.toContain('Ausweis-77');
    expect(log).not.toContain('Gold');
    // The rows of the order saves name the keys, so the log still says what was changed.
    expect(log).toContain('custom_fields.auftrag_wahl');
    expect(
      await prisma.invoice.findFirstOrThrow({ where: { id: issued.id } }),
    ).toEqual(issued);
  });
});
