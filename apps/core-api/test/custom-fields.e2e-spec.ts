import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import {
  MAX_CUSTOM_FIELDS_PER_ENTITY,
  MAX_CUSTOM_FIELD_TEXT_LENGTH,
} from '../src/custom-fields/custom-fields.constants.js';
import { McpOrderHistoryReadService } from '../src/mcp/mcp-order-history-read.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

describe('Custom fields (AUT-1043 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let tenantAId: string;
  let adminToken: string;
  let salesToken: string;
  let customerId: string;
  let vehicleId: string;
  let siteAId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    const tenantA = await createTestTenant(basePrisma, 'aut1043');
    tenantAId = tenantA.tenantId;
    adminToken = createTestAuthToken(authService, tenantA, { role: 'ADMIN' });

    const salesUser = await basePrisma.user.create({
      data: {
        firebaseUid: `e2e-sales-1043-${Date.now()}`,
        email: `sales-1043-${Date.now()}@example.com`,
      },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenantAId,
      userId: salesUser.id,
      role: 'SALES',
    });
    salesToken = createTestAuthToken(authService, tenantA, {
      sub: salesUser.firebaseUid ?? undefined,
      email: salesUser.email ?? undefined,
      role: 'SALES',
    });

    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    const siteA = await prismaA.site.findFirst({
      where: { tenant_id: tenantAId },
      select: { id: true },
    });
    siteAId = siteA!.id;

    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Erika',
        last_name: 'Musterfrau',
        email: `erika-1043-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const vehicle = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantAId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2023,
        plate: 'W-1043CF',
      },
    });
    vehicleId = vehicle.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantAId);
    await teardownTestApp(app);
  });

  const auth = (token: string) => ({
    Authorization: `Bearer ${token}`,
    'x-tenant-id': tenantAId,
    'x-site-id': siteAId,
  });

  it('Scenario 1: WHEN flag is OFF THEN definitions API returns 403 and customer/vehicle omit custom_fields', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: false },
    });

    await request(app.getHttpServer())
      .get('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .expect(403);

    const custRes = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set(auth(adminToken))
      .expect(200);
    expect(custRes.body).not.toHaveProperty('custom_fields');

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set(auth(adminToken))
      .send({ custom_fields: { flottennummer: 'FL-1' } })
      .expect(403);
  });

  it('Scenario 2 & 12: WHEN flag is ON and ADMIN creates a TEXT field THEN it is listed and audited', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    const createRes = await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Flottennummer',
        type: 'TEXT',
        purpose: 'Flottenabrechnung',
      })
      .expect(201);

    expect(createRes.body.key).toBe('flottennummer');
    expect(createRes.body.personal_data).toBe(true);

    const listRes = await request(app.getHttpServer())
      .get('/api/custom-fields/definitions?entity=CUSTOMER')
      .set(auth(salesToken))
      .expect(200);
    expect(
      listRes.body.some((d: { key: string }) => d.key === 'flottennummer'),
    ).toBe(true);

    const audit = await prismaA.auditLog.findFirst({
      where: {
        tenant_id: tenantAId,
        entity_type: 'CustomFieldDefinition',
        entity_id: createRes.body.id,
        action: 'CREATE',
      },
    });
    expect(audit).not.toBeNull();

    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${createRes.body.id}`)
      .set(auth(adminToken))
      .send({ version: 1, purpose: 'Flottenabrechnung aktualisiert' })
      .expect(200);

    const updateAudit = await prismaA.auditLog.findFirst({
      where: {
        tenant_id: tenantAId,
        entity_type: 'CustomFieldDefinition',
        entity_id: createRes.body.id,
        action: 'UPDATE',
      },
    });
    expect(updateAudit).not.toBeNull();
    expect(updateAudit?.actor_user_id).toBeTruthy();
    expect(updateAudit?.diff).toEqual(
      expect.objectContaining({
        changedFields: expect.arrayContaining(['purpose']),
        diff: expect.objectContaining({
          purpose: {
            before: 'Flottenabrechnung',
            after: 'Flottenabrechnung aktualisiert',
          },
        }),
      }),
    );

    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${createRes.body.id}`)
      .set(auth(adminToken))
      .send({ version: 2, purpose: 'Flottenabrechnung' })
      .expect(200);
  });

  it('Scenario 3: WHEN an advisor edits the value inline THEN it is saved and validated by type', async () => {
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set(auth(salesToken))
      .send({ custom_fields: { flottennummer: 'FL-42' } })
      .expect(200);
    expect(patchRes.body.custom_fields).toEqual({ flottennummer: 'FL-42' });

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'VEHICLE',
        label: 'Stellplatz',
        type: 'TEXT',
        purpose: 'Werkstattsteuerung',
      })
      .expect(201);

    const vehPatch = await request(app.getHttpServer())
      .patch(`/api/vehicles/${vehicleId}`)
      .set(auth(salesToken))
      .send({ custom_fields: { stellplatz: 'B4' } })
      .expect(200);
    expect(vehPatch.body.custom_fields).toEqual({ stellplatz: 'B4' });
  });

  it('AUT-2191: WHEN a field is searchable THEN list search and global search find its value, a non-searchable field is not found', async () => {
    const searchable = await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'VEHICLE',
        label: 'Schluesselnummer',
        type: 'TEXT',
        purpose: 'Schluesselverwaltung',
        searchable: true,
        show_as_column: true,
      })
      .expect(201);
    expect(searchable.body.searchable).toBe(true);
    expect(searchable.body.show_as_column).toBe(true);
    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'VEHICLE',
        label: 'Interne Notiz',
        type: 'TEXT',
        purpose: 'Interne Hinweise',
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/vehicles/${vehicleId}`)
      .set(auth(salesToken))
      .send({
        custom_fields: {
          schluesselnummer: 'Brett 17',
          interne_notiz: 'Haken 99',
        },
      })
      .expect(200);

    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set(auth(salesToken))
      .expect(200);
    const scopeContext = (handshake.body as { scopeContext: string })
      .scopeContext;
    const listIds = async (term: string) => {
      const res = await request(app.getHttpServer())
        .get(
          `/api/vehicles?pagination=cursor&limit=10&search=${encodeURIComponent(term)}`,
        )
        .set(auth(salesToken))
        .set(SCOPE_CONTEXT_HEADER, scopeContext)
        .expect(200);
      return (res.body.data as Array<{ id: string }>).map((v) => v.id);
    };
    const globalIds = async (term: string) => {
      const res = await request(app.getHttpServer())
        .get('/api/search')
        .set(auth(salesToken))
        .query({ q: term })
        .expect(200);
      return (
        res.body.groups as Array<{ results: Array<{ id: string }> }>
      ).flatMap((g) => g.results.map((r) => r.id));
    };

    expect(await listIds('brett 17')).toContain(vehicleId);
    expect(await globalIds('Brett 17')).toContain(vehicleId);
    expect(await listIds('Haken 99')).not.toContain(vehicleId);
    expect(await globalIds('Haken 99')).not.toContain(vehicleId);

    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${searchable.body.id}`)
      .set(auth(adminToken))
      .send({ version: 1, searchable: false })
      .expect(200);
    expect(await listIds('Brett 17')).not.toContain(vehicleId);
    expect(await globalIds('Brett 17')).not.toContain(vehicleId);
  });

  it('AUT-3528: WHEN "enthält" is filtered in another case THEN customers and vehicles are still found', async () => {
    const def = await prismaA.customFieldDefinition.createMany({
      data: (['CUSTOMER', 'VEHICLE'] as const).map((entity) => ({
        tenant_id: tenantAId,
        entity,
        key: 'flotte_case',
        label: 'Flotte',
        type: 'TEXT' as const,
        purpose: 'Werkstattsteuerung',
        sort_order: 700,
      })),
    });
    expect(def.count).toBe(2);
    const custom_fields = { flotte_case: 'Fuhrpark West' };
    // Own records: later scenarios assert the custom_fields of the shared ones.
    const fleet = await prismaA.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Franz',
        last_name: 'Fuhrpark',
        type: 'PRIVATE',
        custom_fields,
      },
    });
    const car = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantAId,
        customer_id: fleet.id,
        make: 'VW',
        model: 'Caddy',
        year: 2023,
        plate: 'W-3528FP',
        custom_fields,
      },
    });

    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set(auth(adminToken))
      .expect(200);
    const { scopeContext } = handshake.body as { scopeContext: string };
    const found = async (path: string, value: string) => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set(auth(adminToken))
        .set(SCOPE_CONTEXT_HEADER, scopeContext)
        .query({ pagination: 'cursor', 'cf.flotte_case[contains]': value })
        .expect(200);
      return (res.body as { data: { id: string }[] }).data.map((row) => row.id);
    };

    for (const value of ['fuhrpark', 'FUHRPARK', 'Fuhrpark']) {
      expect(await found('/api/customers', value)).toEqual([fleet.id]);
      expect(await found('/api/vehicles', value)).toEqual([car.id]);
    }
    expect(await found('/api/customers', 'fuhrpark ost')).toEqual([]);
  });

  it('AUT-3527: WHEN a customer field is searchable THEN list, count and global search find its value; unmarked, archived and foreign-tenant values stay hidden', async () => {
    const createField = async (label: string, searchable: boolean) => {
      const res = await request(app.getHttpServer())
        .post('/api/custom-fields/definitions')
        .set(auth(adminToken))
        .send({
          entity: 'CUSTOMER',
          label,
          type: 'TEXT',
          purpose: 'Flottenverwaltung',
          searchable,
        })
        .expect(201);
      return res.body.id as string;
    };
    const fleetId = await createField('Flotte', true);
    await createField('Referenzstelle', false);
    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set(auth(salesToken))
      .send({
        custom_fields: {
          flotte: 'Fuhrpark West',
          referenzstelle: 'Referat Nord',
        },
      })
      .expect(200);

    const tenantB = await createTestTenant(basePrisma, 'aut3527');
    const prismaB = createTenantAwarePrisma(basePrisma, tenantB.tenantId);
    const foreign = await prismaB.customer.create({
      data: {
        tenant_id: tenantB.tenantId,
        first_name: 'Fremd',
        last_name: 'Kunde',
        type: 'PRIVATE',
        custom_fields: { flotte: 'Fuhrpark West' },
      },
    });

    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set(auth(salesToken))
      .expect(200);
    const scopeContext = (handshake.body as { scopeContext: string })
      .scopeContext;
    const scoped = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set(auth(salesToken))
        .set(SCOPE_CONTEXT_HEADER, scopeContext)
        .expect(200);
    const listIds = async (term: string) => {
      const res = await scoped(
        `/api/customers?pagination=cursor&limit=10&search=${encodeURIComponent(term)}`,
      );
      return (res.body.data as Array<{ id: string }>).map((c) => c.id);
    };
    const count = async (term: string) => {
      const res = await scoped(
        `/api/customers/capped-count?search=${encodeURIComponent(term)}`,
      );
      return res.body.count as number;
    };
    const globalHits = async (term: string) => {
      const res = await request(app.getHttpServer())
        .get('/api/search')
        .set(auth(salesToken))
        .query({ q: term })
        .expect(200);
      return (
        res.body.groups as Array<{
          results: Array<{ id: string; subtitle: string | null }>;
        }>
      ).flatMap((g) => g.results);
    };

    try {
      expect(await listIds('fuhrpark west')).toEqual([customerId]);
      expect(await count('Fuhrpark West')).toBe(1);
      const hits = await globalHits('Fuhrpark West');
      expect(hits.map((h) => h.id)).toContain(customerId);
      expect(hits.map((h) => h.id)).not.toContain(foreign.id);
      expect(hits.find((h) => h.id === customerId)?.subtitle).toContain(
        'Flotte: Fuhrpark West',
      );

      expect(await listIds('Referat Nord')).toEqual([]);
      expect((await globalHits('Referat Nord')).map((h) => h.id)).not.toContain(
        customerId,
      );

      await prismaA.customFieldDefinition.update({
        where: { id: fleetId, tenant_id: tenantAId },
        data: { archived: true },
      });
      expect(await listIds('Fuhrpark West')).toEqual([]);
      expect(await count('Fuhrpark West')).toBe(0);
      expect(
        (await globalHits('Fuhrpark West')).map((h) => h.id),
      ).not.toContain(customerId);
    } finally {
      await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    }
  });

  it('AUT-2191: WHEN a non-OWNER/ADMIN role patches searchable or show_as_column THEN API returns 403 and the flags stay false', async () => {
    const existing = await prismaA.customFieldDefinition.findFirstOrThrow({
      where: { tenant_id: tenantAId, entity: 'VEHICLE', key: 'interne_notiz' },
    });
    const created = { body: { id: existing.id } };
    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${created.body.id}`)
      .set(auth(salesToken))
      .send({ version: 1, searchable: true, show_as_column: true })
      .expect(403);
    const row = await prismaA.customFieldDefinition.findFirstOrThrow({
      where: { id: created.body.id, tenant_id: tenantAId },
    });
    expect(row.searchable).toBe(false);
    expect(row.show_as_column).toBe(false);
  });

  it('Scenario 4: WHEN value exceeds max length or SELECT value is invalid THEN API returns 422', async () => {
    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set(auth(salesToken))
      .send({
        custom_fields: {
          flottennummer: 'x'.repeat(MAX_CUSTOM_FIELD_TEXT_LENGTH + 1),
        },
      })
      .expect(422);

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Kontaktkanal',
        type: 'SELECT',
        options: ['Telefon', 'E-Mail'],
        purpose: 'Kundenkontakt',
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/customers/${customerId}`)
      .set(auth(salesToken))
      .send({ custom_fields: { kontaktkanal: 'Fax' } })
      .expect(422);
  });

  it('Scenario 5: WHEN a non-OWNER/ADMIN role tries to create a definition THEN API returns 403', async () => {
    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(salesToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Verboten',
        type: 'TEXT',
        purpose: 'Test',
      })
      .expect(403);
  });

  it('Scenario 6: WHEN ADMIN names a field "Gesundheitszustand" THEN blocked; warning keyword needs confirmation', async () => {
    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Gesundheitszustand',
        type: 'TEXT',
        purpose: 'Test',
      })
      .expect(422);

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Allergie Hinweis',
        type: 'TEXT',
        purpose: 'Kaffee',
      })
      .expect(422);

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Allergie Hinweis',
        type: 'TEXT',
        purpose: 'Kaffee-Service',
        confirmNoArt9: true,
      })
      .expect(201);
  });

  it('Scenario 7: WHEN tenant has max number of fields THEN creating another returns 422', async () => {
    const existingCount = await prismaA.customFieldDefinition.count({
      where: { tenant_id: tenantAId, entity: 'VEHICLE', archived: false },
    });
    const toCreate = MAX_CUSTOM_FIELDS_PER_ENTITY - existingCount;
    for (let i = 0; i < toCreate; i++) {
      await prismaA.customFieldDefinition.create({
        data: {
          tenant_id: tenantAId,
          entity: 'VEHICLE',
          key: `veh_limit_${i}`,
          label: `Veh Limit ${i}`,
          type: 'TEXT',
          purpose: 'Limit test',
          sort_order: 100 + i,
        },
      });
    }

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'VEHICLE',
        label: 'Over Limit',
        type: 'TEXT',
        purpose: 'Test',
      })
      .expect(422);
  });

  it('Scenario 10: WHEN ADMIN exports the field catalogue THEN CSV lists definitions with purpose and personal_data', async () => {
    const csvRes = await request(app.getHttpServer())
      .get('/api/custom-fields/definitions/export')
      .set(auth(adminToken))
      .expect(200);

    expect(csvRes.text).toContain(
      'entity,key,label,type,purpose,personal_data,retention_class,archived',
    );
    expect(csvRes.text).toContain(
      'CUSTOMER,flottennummer,Flottennummer,TEXT,Flottenabrechnung,true,PARENT_OBJECT,false',
    );
  });

  it('Scenario 11 & Anti-criterion 2 & Scenario 8: archived/flag-OFF values are hidden in file but included in Art 15 export', async () => {
    const defsRes = await request(app.getHttpServer())
      .get('/api/custom-fields/definitions?entity=CUSTOMER')
      .set(auth(adminToken))
      .expect(200);
    const flottenDef = defsRes.body.find(
      (d: { key: string }) => d.key === 'flottennummer',
    );

    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${flottenDef.id}`)
      .set(auth(adminToken))
      .send({ version: flottenDef.version, archived: true })
      .expect(200);

    const custWhileOn = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set(auth(salesToken))
      .expect(200);
    expect(custWhileOn.body.custom_fields).not.toHaveProperty('flottennummer');

    // Turn flag OFF -> Art 15 package still includes customer and vehicle values with labels
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: false },
    });

    const art15Res = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/art15-export`)
      .set(auth(adminToken))
      .expect(200);

    expect(art15Res.body.customer.custom_fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'flottennummer',
          label: 'Flottennummer',
          value: 'FL-42',
          archived: true,
        }),
      ]),
    );
    expect(art15Res.body.vehicles[0].custom_fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'stellplatz',
          label: 'Stellplatz',
          value: 'B4',
        }),
      ]),
    );
  });

  it('Anti-criterion 3: MCP getCustomer and Outbox template do not expose custom_fields', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });
    const mcpRead = app.get(McpOrderHistoryReadService);
    const { TenantContextStorage } =
      await import('../src/common/services/tenant-context.storage.js');
    const mcpCustomer = await TenantContextStorage.run(async () => {
      TenantContextStorage.setUser({
        userId: `e2e-user-${tenantAId}`,
        email: `e2e-${tenantAId}@example.com`,
        tenantId: tenantAId,
        role: 'ADMIN',
        activeSiteId: siteAId,
      });
      return mcpRead.getCustomer({ customer_id: customerId });
    });
    expect(mcpCustomer).not.toHaveProperty('custom_fields');
    expect(JSON.stringify(mcpCustomer)).not.toContain('FL-42');
  });

  it('Regression: customer detail and MCP strip custom_fields from workshop_orders[].vehicle and reserved_for_customer while flag is ON', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    const reservedCustomer = await prismaA.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Reserved',
        last_name: 'Kunde',
        email: `reserved-1043-${Date.now()}@example.com`,
        type: 'PRIVATE',
        custom_fields: { flottennummer: 'RESERVED-SECRET' },
      },
    });

    await prismaA.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: tenantAId },
      data: { reserved_for_customer_id: reservedCustomer.id },
    });

    await prismaA.workshopOrder.create({
      data: {
        tenant_id: tenantAId,
        site_id: siteAId,
        customer_id: customerId,
        vehicle_id: vehicleId,
        order_number: `WO-1043-${Date.now()}`,
        odometer: 10000,
        fuel_level: 50,
      },
    });

    const detailRes = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}`)
      .set(auth(adminToken))
      .expect(200);

    expect(detailRes.body).toHaveProperty('custom_fields');
    expect(detailRes.body.vehicles[0]).not.toHaveProperty('custom_fields');
    expect(detailRes.body.vehicles[0].reserved_for_customer).not.toHaveProperty(
      'custom_fields',
    );
    expect(detailRes.body.workshop_orders[0].vehicle).not.toHaveProperty(
      'custom_fields',
    );
    expect(JSON.stringify(detailRes.body)).not.toContain('RESERVED-SECRET');

    const mcpRead = app.get(McpOrderHistoryReadService);
    const { TenantContextStorage } =
      await import('../src/common/services/tenant-context.storage.js');
    const mcpCustomer = await TenantContextStorage.run(async () => {
      TenantContextStorage.setUser({
        userId: `e2e-user-${tenantAId}`,
        email: `e2e-${tenantAId}@example.com`,
        tenantId: tenantAId,
        role: 'ADMIN',
        activeSiteId: siteAId,
      });
      return mcpRead.getCustomer({ customer_id: customerId });
    });
    expect(JSON.stringify(mcpCustomer)).not.toContain('RESERVED-SECRET');
    expect(JSON.stringify(mcpCustomer)).not.toContain('"custom_fields"');

    await prismaA.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: tenantAId },
      data: { reserved_for_customer_id: null },
    });
    // An open order blocks the GDPR erasure that a later scenario runs for this customer (AUT-2819).
    await prismaA.workshopOrder.updateMany({
      where: { tenant_id: tenantAId, customer_id: customerId },
      data: { status: 'CANCELLED' },
    });
  });

  describe('AUT-1476: custom_fields updates are serialised per row', () => {
    // Inserted directly: Scenario 7 already filled the per-entity limit.
    const addDefinition = (
      entity: 'CUSTOMER' | 'VEHICLE',
      key: string,
      label: string,
    ) =>
      prismaA.customFieldDefinition.create({
        data: {
          tenant_id: tenantAId,
          entity,
          key,
          label,
          type: 'TEXT',
          purpose: 'Werkstattsteuerung',
          sort_order: 500,
        },
      });

    beforeAll(async () => {
      await basePrisma.tenant.update({
        where: { id: tenantAId },
        data: { custom_fields_enabled: true },
      });
      await addDefinition('CUSTOMER', 'kostenstelle', 'Kostenstelle');
      await addDefinition('CUSTOMER', 'ansprechzeit', 'Ansprechzeit');
      await addDefinition('VEHICLE', 'tankkarte', 'Tankkarte');
    });

    it('WHEN two PATCH requests set different custom fields on one customer THEN both values are kept', async () => {
      const customer = await prismaA.customer.create({
        data: {
          tenant_id: tenantAId,
          first_name: 'Parallel',
          last_name: 'Kunde',
          type: 'PRIVATE',
        },
      });
      const patch = (custom_fields: Record<string, string>) =>
        request(app.getHttpServer())
          .patch(`/api/customers/${customer.id}`)
          .set(auth(salesToken))
          .send({ custom_fields });

      const [a, b] = await Promise.all([
        patch({ kostenstelle: 'K-1' }),
        patch({ ansprechzeit: 'morgens' }),
      ]);

      expect([a.status, b.status]).toEqual([200, 200]);
      const stored = await prismaA.customer.findFirstOrThrow({
        where: { id: customer.id },
        select: { custom_fields: true },
      });
      expect(stored.custom_fields).toEqual({
        kostenstelle: 'K-1',
        ansprechzeit: 'morgens',
      });
    });

    it('WHEN two PATCH requests set different custom fields on one vehicle THEN both values are kept', async () => {
      const vehicle = await prismaA.vehicle.create({
        data: {
          tenant_id: tenantAId,
          make: 'VW',
          model: 'Polo',
          year: 2021,
          plate: 'W-1476PV',
        },
      });
      const patch = (custom_fields: Record<string, string>) =>
        request(app.getHttpServer())
          .patch(`/api/vehicles/${vehicle.id}`)
          .set(auth(salesToken))
          .send({ custom_fields });

      const [a, b] = await Promise.all([
        patch({ stellplatz: 'C7' }),
        patch({ tankkarte: 'TK-9' }),
      ]);

      expect([a.status, b.status]).toEqual([200, 200]);
      const stored = await prismaA.vehicle.findFirstOrThrow({
        where: { id: vehicle.id },
        select: { custom_fields: true },
      });
      expect(stored.custom_fields).toEqual({
        stellplatz: 'C7',
        tankkarte: 'TK-9',
      });
    });

    it('WHEN a custom_fields PATCH runs parallel to erase THEN no value stored before the erasure survives', async () => {
      const customer = await prismaA.customer.create({
        data: {
          tenant_id: tenantAId,
          first_name: 'Erase',
          last_name: 'Race',
          type: 'PRIVATE',
          custom_fields: { kostenstelle: 'ALT' },
        },
      });
      const vehicle = await prismaA.vehicle.create({
        data: {
          tenant_id: tenantAId,
          customer_id: customer.id,
          make: 'VW',
          model: 'Up',
          year: 2020,
          plate: 'W-1476ER',
          custom_fields: { tankkarte: 'ALT' },
        },
      });

      const [patchCustomer, patchVehicle, erase] = await Promise.all([
        request(app.getHttpServer())
          .patch(`/api/customers/${customer.id}`)
          .set(auth(salesToken))
          .send({ custom_fields: { ansprechzeit: 'neu' } }),
        request(app.getHttpServer())
          .patch(`/api/vehicles/${vehicle.id}`)
          .set(auth(salesToken))
          .send({ custom_fields: { stellplatz: 'neu' } }),
        request(app.getHttpServer())
          .post(`/api/customers/${customer.id}/erase`)
          .set(auth(adminToken)),
      ]);

      expect(patchCustomer.status).toBe(200);
      expect(patchVehicle.status).toBe(200);
      expect(erase.status).toBeLessThan(300);
      const customerAfter = await prismaA.customer.findFirstOrThrow({
        where: { id: customer.id },
        select: { custom_fields: true },
      });
      const vehicleAfter = await prismaA.vehicle.findFirstOrThrow({
        where: { id: vehicle.id },
        select: { custom_fields: true },
      });
      expect(customerAfter.custom_fields).not.toHaveProperty('kostenstelle');
      expect(vehicleAfter.custom_fields).not.toHaveProperty('tankkarte');
    });
  });

  it('Scenario 9 & Anti-criterion 1: WHEN customer is erased THEN owned custom_fields are cleared and party-only vehicle values stay out of Art. 15 and on owner row', async () => {
    const ownerCustomer = await prismaA.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Owner',
        last_name: 'Kunde',
        email: `owner-1043-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const partyVehicle = await prismaA.vehicle.create({
      data: {
        tenant_id: tenantAId,
        customer_id: ownerCustomer.id,
        make: 'BMW',
        model: '320d',
        year: 2022,
        plate: 'W-PARTY1',
        custom_fields: { stellplatz: 'OWNER-ONLY' },
      },
    });
    await prismaA.vehicleParty.create({
      data: {
        tenant_id: tenantAId,
        vehicle_id: partyVehicle.id,
        customer_id: customerId,
        role: 'DRIVER',
        source: 'MANUAL',
      },
    });

    await prismaA.customer.update({
      where: { id: customerId },
      data: {
        salutation: 'MR',
        block_reason: 'Offene Rechnung',
        legacy_restricted_reason: 'Altbestand',
        payment_terms_text: '14 Tage netto',
      },
    });
    const contactPoint = await prismaA.customerContactPoint.create({
      data: {
        tenant_id: tenantAId,
        customer_id: customerId,
        channel: 'EMAIL',
        encrypted_address: 'enc:max@example.com',
        address_fingerprint: `fp-${Date.now()}`,
        is_current: true,
      },
    });

    const art15Res = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/art15-export`)
      .set(auth(adminToken))
      .expect(200);

    expect(
      art15Res.body.vehicles.map((v: { id: string }) => v.id),
    ).not.toContain(partyVehicle.id);
    expect(JSON.stringify(art15Res.body)).not.toContain('OWNER-ONLY');
    expect(Array.isArray(art15Res.body.contact_points)).toBe(true);
    expect(art15Res.body.contact_points).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: contactPoint.id, channel: 'EMAIL' }),
      ]),
    );
    expect(Array.isArray(art15Res.body.consent_events)).toBe(true);
    expect(Array.isArray(art15Res.body.sales_orders)).toBe(true);
    expect(Array.isArray(art15Res.body.workshop_orders)).toBe(true);
    expect(Array.isArray(art15Res.body.invoices)).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/erase`)
      .set(auth(adminToken))
      .expect(201);

    const [dbCustomer, dbContactPoint, dbVehicle, dbPartyVehicle] =
      await Promise.all([
        prismaA.customer.findFirst({
          where: { id: customerId, tenant_id: tenantAId },
          select: {
            custom_fields: true,
            first_name: true,
            salutation: true,
            block_reason: true,
            legacy_restricted_reason: true,
            payment_terms_text: true,
          },
        }),
        prismaA.customerContactPoint.findFirst({
          where: { id: contactPoint.id, tenant_id: tenantAId },
          select: { encrypted_address: true, is_current: true },
        }),
        prismaA.vehicle.findFirst({
          where: { id: vehicleId, tenant_id: tenantAId },
          select: { custom_fields: true },
        }),
        prismaA.vehicle.findFirst({
          where: { id: partyVehicle.id, tenant_id: tenantAId },
          select: { custom_fields: true },
        }),
      ]);

    expect(dbCustomer?.custom_fields).toEqual({});
    expect(dbCustomer?.first_name).toBe('Anonymisiert');
    expect(dbCustomer?.salutation).toBeNull();
    expect(dbCustomer?.block_reason).toBeNull();
    expect(dbCustomer?.legacy_restricted_reason).toBeNull();
    expect(dbCustomer?.payment_terms_text).toBeNull();
    expect(dbContactPoint?.encrypted_address).toBe('ERASED');
    expect(dbContactPoint?.is_current).toBe(false);
    expect(dbVehicle?.custom_fields).toEqual({});
    expect(dbPartyVehicle?.custom_fields).toEqual({ stellplatz: 'OWNER-ONLY' });
  });

  it('WHEN a definition is created without purpose THEN the code is CUSTOM_FIELD_PURPOSE_REQUIRED', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    const res = await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Ohne Zweck 1096',
        type: 'TEXT',
      })
      .expect(422);

    expect(res.body.code).toBe('CUSTOM_FIELD_PURPOSE_REQUIRED');
  });

  it('WHEN a duplicate key is posted THEN the code is CUSTOM_FIELD_KEY_CONFLICT', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Notiz 1096',
        type: 'TEXT',
        purpose: 'Interne Notiz',
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        key: 'notiz_1096',
        label: 'Notiz 1096',
        type: 'TEXT',
        purpose: 'Interne Notiz',
      })
      .expect(409);

    expect(res.body.code).toBe('CUSTOM_FIELD_KEY_CONFLICT');
  });

  it('WHEN the same label is posted twice without a key THEN the second key is numbered and stays fixed', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });
    const body = {
      entity: 'CUSTOMER',
      label: '2. Schlüssel',
      type: 'TEXT',
      purpose: 'Schlüsselverwaltung',
    };
    const post = () =>
      request(app.getHttpServer())
        .post('/api/custom-fields/definitions')
        .set(auth(adminToken))
        .send(body)
        .expect(201);

    expect((await post()).body.key).toBe('feld_2_schluessel');
    const second = await post();
    expect(second.body.key).toBe('feld_2_schluessel_2');

    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${second.body.id}`)
      .set(auth(adminToken))
      .send({ version: 1, key: 'anderer_schluessel' })
      .expect(400);
    const renamed = await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${second.body.id}`)
      .set(auth(adminToken))
      .send({ version: 1, label: 'Ersatzschlüssel' })
      .expect(200);
    expect(renamed.body.key).toBe('feld_2_schluessel_2');
  });

  it('WHEN the label is Religion THEN the code is CUSTOM_FIELD_ART9_BLOCKED', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    const res = await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Religion',
        type: 'TEXT',
        purpose: 'Nicht zulässig',
      })
      .expect(422);

    expect(res.body.code).toBe('CUSTOM_FIELD_ART9_BLOCKED');
    expect(res.body).not.toHaveProperty('matchedKeywords');
  });

  it('WHEN a customer is created with an invalid SELECT value THEN the code is CUSTOM_FIELD_VALUE_INVALID', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    await request(app.getHttpServer())
      .post('/api/custom-fields/definitions')
      .set(auth(adminToken))
      .send({
        entity: 'CUSTOMER',
        label: 'Kanal 1096',
        type: 'SELECT',
        options: ['Telefon', 'E-Mail'],
        purpose: 'Kontaktweg',
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/api/customers')
      .set(auth(adminToken))
      .send({
        first_name: 'Ada',
        last_name: 'Select',
        type: 'PRIVATE',
        custom_fields: { kanal_1096: 'Fax' },
      })
      .expect(422);

    expect(res.body.code).toBe('CUSTOM_FIELD_VALUE_INVALID');
  });

  it('WHEN an import dry-run maps an unknown custom-field key THEN the code is CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED', async () => {
    await basePrisma.tenant.update({
      where: { id: tenantAId },
      data: { custom_fields_enabled: true },
    });

    const csv = serializeCsv(
      ['Kunden-Nr', 'Typ', 'Vorname', 'Nachname', 'Extra'],
      [['CF-1096', 'PRIVATE', 'Ada', 'Import', 'x']],
      ';',
    );

    const res = await request(app.getHttpServer())
      .post('/api/imports')
      .set(auth(adminToken))
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field(
        'mapping',
        JSON.stringify({
          external_id: 'Kunden-Nr',
          type: 'Typ',
          first_name: 'Vorname',
          last_name: 'Nachname',
          'custom_fields.missing_key_1096': 'Extra',
        }),
      )
      .attach('file', Buffer.from(csv, 'utf8'), 'customers-cf-1096.csv')
      .expect(422);

    expect(res.body.code).toBe('CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED');
  });

  describe('AUT-4643 reserved keys', () => {
    const reserved = [
      'mail_stop',
      'mail_stop_origin',
      'mail_stop_at',
      'mail_stop_by',
      'mail_stop_removed_at',
      'mail_stop_removed_by',
      'mail_stop_removed_reason',
      'mail_stop_removed_consent_id',
      'privacy_objection',
      'privacy_objection_origin',
      'privacy_objection_at',
      'privacy_objection_by',
      'privacy_objection_removed_at',
      'privacy_objection_removed_by',
      'privacy_objection_removed_reason',
      'privacy_objection_removed_consent_id',
    ];

    beforeAll(async () => {
      await basePrisma.tenant.update({
        where: { id: tenantAId },
        data: { custom_fields_enabled: true },
      });
    });

    afterAll(async () => {
      await prismaA.customFieldDefinition.deleteMany({
        where: { tenant_id: tenantAId, key: { in: reserved } },
      });
    });

    it('WHEN ADMIN creates a field with a reserved key THEN API returns 422 and nothing is stored', async () => {
      for (const key of reserved) {
        const res = await request(app.getHttpServer())
          .post('/api/custom-fields/definitions')
          .set(auth(adminToken))
          .send({
            entity: 'CUSTOMER',
            key,
            label: 'Werbesperre',
            type: 'BOOLEAN',
            purpose: 'Test',
          })
          .expect(422);
        expect(res.body.code).toBe('CUSTOM_FIELD_KEY_RESERVED');
      }
      await expect(
        prismaA.customFieldDefinition.count({
          where: { tenant_id: tenantAId, key: { in: reserved } },
        }),
      ).resolves.toBe(0);
    });

    it('WHEN an existing reserved-key field is saved on a customer THEN flags and history stay and the list reports it', async () => {
      const storedAt = new Date().toISOString();
      const flags = {
        mail_stop: true,
        mail_stop_origin: 'PERSON',
        mail_stop_at: storedAt,
        privacy_objection_removed_at: storedAt,
        privacy_objection_removed_reason: 'Widerruf',
      };
      await prismaA.customFieldDefinition.createMany({
        data: Object.keys({ ...flags, privacy_objection: true }).map((key) => ({
          tenant_id: tenantAId,
          entity: 'CUSTOMER' as const,
          key,
          label: key,
          type:
            key === 'mail_stop' || key === 'privacy_objection'
              ? ('BOOLEAN' as const)
              : ('TEXT' as const),
          purpose: 'Altbestand',
        })),
      });
      const customer = await prismaA.customer.create({
        data: {
          tenant_id: tenantAId,
          first_name: 'Rosa',
          last_name: 'Reserviert',
          type: 'PRIVATE',
          custom_fields: flags,
        },
      });

      await request(app.getHttpServer())
        .patch(`/api/customers/${customer.id}`)
        .set(auth(adminToken))
        .send({
          custom_fields: {
            mail_stop: false,
            mail_stop_origin: 'IMPORT',
            mail_stop_at: '',
            privacy_objection: true,
            privacy_objection_removed_at: null,
            privacy_objection_removed_reason: 'geändert',
          },
        })
        .expect(200);

      const stored = await prismaA.customer.findFirstOrThrow({
        where: { id: customer.id, tenant_id: tenantAId },
        select: { custom_fields: true },
      });
      expect(stored.custom_fields).toEqual(flags);

      const list = await request(app.getHttpServer())
        .get('/api/custom-fields/definitions?entity=CUSTOMER')
        .set(auth(adminToken))
        .expect(200);
      const marked = (list.body as { key: string; reserved_key: boolean }[])
        .filter((definition) => definition.reserved_key)
        .map((definition) => definition.key)
        .sort();
      expect(marked).toEqual(
        [...Object.keys(flags), 'privacy_objection'].sort(),
      );
    });
  });

  describe('AUT-1477 reorder definitions', () => {
    const createDef = async (entity: string, label: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/custom-fields/definitions')
        .set(auth(adminToken))
        .send({ entity, label, type: 'TEXT', purpose: 'Reorder test' })
        .expect(201);
      return res.body.id as string;
    };
    const reorder = (token: string, entity: string, orderedIds: string[]) =>
      request(app.getHttpServer())
        .post('/api/custom-fields/definitions/reorder')
        .set(auth(token))
        .send({ entity, orderedIds });
    const sortOrders = async (entity: 'VEHICLE') =>
      (
        await prismaA.customFieldDefinition.findMany({
          where: { tenant_id: tenantAId, entity },
          select: { id: true, sort_order: true },
        })
      ).sort((a, b) => a.sort_order - b.sort_order);
    const reorderAuditCount = () =>
      prismaA.auditLog.count({
        where: {
          tenant_id: tenantAId,
          entity_type: 'CustomFieldDefinition',
          entity_id: 'VEHICLE',
        },
      });

    let tenantBId: string;
    let tenantBDefId: string;
    beforeAll(async () => {
      await basePrisma.tenant.update({
        where: { id: tenantAId },
        data: { custom_fields_enabled: true },
      });
      const tenantB = await createTestTenant(basePrisma, 'aut1477b');
      tenantBId = tenantB.tenantId;
      const def = await createTenantAwarePrisma(
        basePrisma,
        tenantBId,
      ).customFieldDefinition.create({
        data: {
          tenant_id: tenantBId,
          entity: 'VEHICLE',
          key: 'other_tenant_1477',
          label: 'Other tenant 1477',
          type: 'TEXT',
          purpose: 'Reorder test',
          sort_order: 7,
        },
      });
      tenantBDefId = def.id;
    });
    afterAll(async () => {
      await cleanupTestTenantGraph(basePrisma, tenantBId);
    });

    it('WHEN the complete list is sent THEN sort_order is gapless and one audit entry is written; invalid input is rejected without changes', async () => {
      await basePrisma.tenant.update({
        where: { id: tenantAId },
        data: { custom_fields_enabled: true },
      });
      // Earlier scenarios already filled VEHICLE to the limit; reorder those.
      const current = await sortOrders('VEHICLE');
      const [a, , ...rest] = current.map((d) => d.id);
      const c = rest[rest.length - 1];
      const customerDef = await createDef('CUSTOMER', 'Reorder X 1477');
      await request(app.getHttpServer())
        .patch(`/api/custom-fields/definitions/${c}`)
        .set(auth(adminToken))
        .send({ version: 1, archived: true })
        .expect(200);
      const full = [c, ...current.map((d) => d.id).filter((id) => id !== c)];

      const auditBefore = await reorderAuditCount();
      await reorder(adminToken, 'VEHICLE', full).expect(201);
      const after = await sortOrders('VEHICLE');
      expect(after.map((d) => d.id)).toEqual(full);
      expect(after.map((d) => d.sort_order)).toEqual(
        full.map((_, index) => index),
      );
      expect(await reorderAuditCount()).toBe(auditBefore + 1);

      const unknown = '99999999-9999-4999-8999-999999999999';
      for (const ids of [
        full.slice(0, -1),
        [...full, unknown],
        [...full.slice(0, -1), unknown],
        [...full.slice(0, -1), customerDef],
        [...full.slice(0, -1), tenantBDefId],
        [...full, tenantBDefId],
      ]) {
        const res = await reorder(adminToken, 'VEHICLE', ids).expect(422);
        expect(res.body.code).toBe('CUSTOM_FIELD_REORDER_INVALID');
      }
      expect((await sortOrders('VEHICLE')).map((d) => d.id)).toEqual(full);
      expect(await reorderAuditCount()).toBe(auditBefore + 1);
      const otherTenantDef = await createTenantAwarePrisma(
        basePrisma,
        tenantBId,
      ).customFieldDefinition.findFirst({
        where: { id: tenantBDefId, tenant_id: tenantBId },
        select: { sort_order: true },
      });
      expect(otherTenantDef?.sort_order).toBe(7);

      await reorder(adminToken, 'VEHICLE', [...full, a]).expect(400);
      await reorder(adminToken, 'VEHICLE', []).expect(400);
      await reorder(
        adminToken,
        'VEHICLE',
        Array.from(
          { length: 501 },
          (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        ),
      ).expect(400);
      expect(await reorderAuditCount()).toBe(auditBefore + 1);
    });

    it('WHEN a non-OWNER/ADMIN reorders THEN API returns 403', async () => {
      await reorder(salesToken, 'VEHICLE', [
        '99999999-9999-4999-8999-999999999999',
      ]).expect(403);
    });
  });

  describe('AUT-3531: removing SELECT options that are in use', () => {
    type Entity = 'CUSTOMER' | 'VEHICLE';

    // Inserted directly: Scenario 7 already filled the per-entity limit.
    const addSelect = (entity: Entity, key: string) =>
      prismaA.customFieldDefinition.create({
        data: {
          tenant_id: tenantAId,
          entity,
          key,
          label: key,
          type: 'SELECT',
          options: ['Gold', 'Silber', 'Bronze'],
          purpose: 'Werkstattsteuerung',
          sort_order: 600,
        },
      });
    const addCustomer = (custom_fields: Record<string, string>) =>
      prismaA.customer.create({
        data: {
          tenant_id: tenantAId,
          first_name: 'Option',
          last_name: 'Kunde',
          type: 'PRIVATE',
          custom_fields,
        },
      });
    const storedCustomer = async (id: string) =>
      (
        await prismaA.customer.findFirstOrThrow({
          where: { id, tenant_id: tenantAId },
          select: { custom_fields: true },
        })
      ).custom_fields;
    const patchDefinition = (id: string, body: object, token = adminToken) =>
      request(app.getHttpServer())
        .patch(`/api/custom-fields/definitions/${id}`)
        .set(auth(token))
        .send({ version: 1, ...body });
    const usage = (id: string, token = adminToken) =>
      request(app.getHttpServer())
        .get(`/api/custom-fields/definitions/${id}/usage`)
        .set(auth(token));

    beforeAll(async () => {
      await basePrisma.tenant.update({
        where: { id: tenantAId },
        data: { custom_fields_enabled: true },
      });
    });

    it('WHEN ADMIN reads the usage THEN only records of the own tenant are counted per value', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_count');
      await addCustomer({ kartentyp_count: 'Gold' });
      await addCustomer({ kartentyp_count: 'Gold' });
      await addCustomer({ kartentyp_count: 'Silber' });
      await addCustomer({});

      const foreign = await createTestTenant(basePrisma, 'aut3531-foreign');
      try {
        await createTenantAwarePrisma(
          basePrisma,
          foreign.tenantId,
        ).customer.create({
          data: {
            tenant_id: foreign.tenantId,
            first_name: 'Fremd',
            last_name: 'Kunde',
            type: 'PRIVATE',
            custom_fields: { kartentyp_count: 'Gold' },
          },
        });

        const res = await usage(def.id).expect(200);
        expect(res.body.total).toBe(3);
        expect(res.body.values).toEqual(
          expect.arrayContaining([
            { value: 'Gold', count: 2 },
            { value: 'Silber', count: 1 },
          ]),
        );
        expect(res.body.values).toHaveLength(2);
      } finally {
        await cleanupTestTenantGraph(basePrisma, foreign.tenantId);
      }
    });

    it('WHEN the usage of a TEXT field is read THEN only the total is returned, no stored texts', async () => {
      const def = await prismaA.customFieldDefinition.create({
        data: {
          tenant_id: tenantAId,
          entity: 'CUSTOMER',
          key: 'freitext_count',
          label: 'freitext_count',
          type: 'TEXT',
          purpose: 'Werkstattsteuerung',
          sort_order: 600,
        },
      });
      await addCustomer({ freitext_count: 'Stammkunde' });
      await addCustomer({ freitext_count: 'Zahlt bar' });

      const res = await usage(def.id).expect(200);
      expect(res.body).toEqual({ total: 2, values: [] });
    });

    it('WHEN nobody holds a value THEN usage is empty and removing the option retires nothing', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_unused');
      const res = await usage(def.id).expect(200);
      expect(res.body).toEqual({ total: 0, values: [] });

      const patched = await patchDefinition(def.id, {
        options: ['Silber'],
      }).expect(200);
      expect(patched.body.retired_options).toBeNull();
    });

    it('WHEN a non-OWNER/ADMIN reads the usage THEN API returns 403', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_role');
      await usage(def.id, salesToken).expect(403);
    });

    it('WHEN a used option is removed without replacement THEN the value stays in file, filter and on re-send', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_keep');
      await addSelect('CUSTOMER', 'stufe_keep');
      const gold = await addCustomer({ kartentyp_keep: 'Gold' });

      const patched = await patchDefinition(def.id, {
        options: ['Silber'],
      }).expect(200);
      expect(patched.body.retired_options).toEqual(['Gold']);

      const detail = await request(app.getHttpServer())
        .get(`/api/customers/${gold.id}`)
        .set(auth(adminToken))
        .expect(200);
      expect(detail.body.custom_fields).toMatchObject({
        kartentyp_keep: 'Gold',
      });

      const handshake = await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set(auth(adminToken))
        .expect(200);
      const filtered = await request(app.getHttpServer())
        .get('/api/customers')
        .set(auth(adminToken))
        .set(
          SCOPE_CONTEXT_HEADER,
          (handshake.body as { scopeContext: string }).scopeContext,
        )
        .query({ pagination: 'cursor', 'cf.kartentyp_keep[in]': 'Gold' })
        .expect(200);
      expect(filtered.body.data.map((row: { id: string }) => row.id)).toEqual([
        gold.id,
      ]);

      // All fields sent again: the unchanged retired value is accepted.
      await request(app.getHttpServer())
        .patch(`/api/customers/${gold.id}`)
        .set(auth(salesToken))
        .send({
          custom_fields: { kartentyp_keep: 'Gold', stufe_keep: 'Bronze' },
        })
        .expect(200);
      expect(await storedCustomer(gold.id)).toEqual({
        kartentyp_keep: 'Gold',
        stufe_keep: 'Bronze',
      });

      // A retired value cannot be newly picked.
      const other = await addCustomer({ kartentyp_keep: 'Silber' });
      const refused = await request(app.getHttpServer())
        .patch(`/api/customers/${other.id}`)
        .set(auth(salesToken))
        .send({ custom_fields: { kartentyp_keep: 'Gold' } })
        .expect(422);
      expect(refused.body.code).toBe('CUSTOM_FIELD_VALUE_INVALID');

      const restored = await patchDefinition(def.id, {
        version: patched.body.version,
        options: ['Silber', 'Gold'],
      }).expect(200);
      expect(restored.body.retired_options).toBeNull();
    });

    it('WHEN a used option is replaced THEN the records move and keep their other fields', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_move');
      const gold = await addCustomer({
        kartentyp_move: 'Gold',
        flottennummer: 'FL-7',
      });
      const bronze = await addCustomer({ kartentyp_move: 'Bronze' });

      const patched = await patchDefinition(def.id, {
        options: ['Silber', 'Bronze'],
        option_replacements: [{ from: 'Gold', to: 'Silber' }],
      }).expect(200);

      expect(patched.body.retired_options).toBeNull();
      expect(await storedCustomer(gold.id)).toEqual({
        kartentyp_move: 'Silber',
        flottennummer: 'FL-7',
      });
      expect(await storedCustomer(bronze.id)).toEqual({
        kartentyp_move: 'Bronze',
      });
      const audit = await prismaA.auditLog.findFirstOrThrow({
        where: { tenant_id: tenantAId, entity_id: def.id },
      });
      expect(audit.after).toMatchObject({
        option_replacements: [{ from: 'Gold', to: 'Silber', count: 1 }],
      });
    });

    it('WHEN a vehicle option is replaced THEN the vehicle value moves', async () => {
      const def = await addSelect('VEHICLE', 'reifen_move');
      await prismaA.vehicle.update({
        where: { id: vehicleId, tenant_id: tenantAId },
        data: { custom_fields: { reifen_move: 'Gold' } },
      });
      expect((await usage(def.id).expect(200)).body.total).toBe(1);

      await patchDefinition(def.id, {
        options: ['Silber'],
        option_replacements: [{ from: 'Gold', to: 'Silber' }],
      }).expect(200);

      const vehicle = await prismaA.vehicle.findFirstOrThrow({
        where: { id: vehicleId, tenant_id: tenantAId },
        select: { custom_fields: true },
      });
      expect(vehicle.custom_fields).toEqual({ reifen_move: 'Silber' });
    });

    it('WHEN a replacement does not map a removed option to a new one THEN 422 and nothing changes', async () => {
      const def = await addSelect('CUSTOMER', 'kartentyp_invalid');
      const gold = await addCustomer({ kartentyp_invalid: 'Gold' });

      await patchDefinition(def.id, {
        options: ['Silber'],
        option_replacements: [{ from: 'Gold', to: 'Platin' }],
      }).expect(422);
      await patchDefinition(def.id, {
        options: ['Silber'],
        option_replacements: [{ from: 'Silber', to: 'Silber' }],
      }).expect(422);

      expect(await storedCustomer(gold.id)).toEqual({
        kartentyp_invalid: 'Gold',
      });
    });
  });
});
