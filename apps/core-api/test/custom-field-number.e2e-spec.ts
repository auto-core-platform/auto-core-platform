import request from 'supertest';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

const FIELD = 'custom_fields.laenge';

describe('Custom number fields (AUT-3526, e2e)', () => {
  const suite = setupImportE2eSuite('aut3526-number');
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: 'synthetic-import',
    headers: ['external_id', 'type', 'first_name', 'last_name', FIELD],
    auditEntityTypes: ['Customer'],
  });

  beforeEach(async () => {
    const tenantId = suite.tenant.tenantId;
    await suite.basePrisma.tenant.update({
      where: { id: tenantId },
      data: { custom_fields_enabled: true },
    });
    await suite.prisma.importSource.create({
      data: { tenant_id: tenantId, key: 'synthetic-import', label: 'Numbers' },
    });
    await suite.prisma.customFieldDefinition.create({
      data: {
        tenant_id: tenantId,
        entity: 'CUSTOMER',
        key: 'laenge',
        label: 'Länge',
        type: 'NUMBER',
        purpose: 'Test',
      },
    });
  });

  const row = (lastName: string, value: string) => ({
    external_id: lastName,
    type: 'PRIVATE',
    first_name: 'Synthetic',
    last_name: lastName,
    [FIELD]: value,
  });

  async function storedByLastName() {
    const stored = await suite.prisma.customer.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      select: { last_name: true, custom_fields: true },
    });
    return Object.fromEntries(
      stored.map((c) => [c.last_name, c.custom_fields]),
    );
  }

  it('WHEN an import file writes German numbers THEN they are stored unchanged in value', async () => {
    const job = await customers.dryRun([
      row('Grouped', '1.200'),
      row('GroupedDecimal', '1.200,50'),
      row('Comma', '12,5'),
      row('Space', '1 200'),
    ]);
    expect(job.totals).toMatchObject({ create: 4, error: 0 });
    await customers.applyJob(job.id);

    expect(await storedByLastName()).toMatchObject({
      Grouped: { laenge: 1200 },
      GroupedDecimal: { laenge: 1200.5 },
      Comma: { laenge: 12.5 },
      Space: { laenge: 1200 },
    });
  });

  it('WHEN an import file writes a decimal dot THEN "12.5" is stored as 12.5', async () => {
    const job = await customers.dryRun([row('Dot', '12.5')]);
    await customers.applyJob(job.id);

    expect(await storedByLastName()).toMatchObject({ Dot: { laenge: 12.5 } });
  });

  it.each([
    ['thousands', 1200],
    ['decimal', 1.2],
  ] as const)(
    'WHEN "1.200" stands alone and the user answers "%s" THEN %d is stored',
    async (reading, stored) => {
      const job = await customers.dryRun([row('Alone', '1.200')], {
        ambiguous_number_reading: reading,
      });
      await customers.applyJob(job.id);

      expect(await storedByLastName()).toMatchObject({
        Alone: { laenge: stored },
      });
    },
  );

  it('WHEN an import cell is not a number THEN the row names the field with the number code', async () => {
    const job = await customers.dryRun([row('Text', 'abc')]);
    const [only] = await customers.rowsOf(job.id);

    expect([...(only.errors ?? []), ...(only.warnings ?? [])]).toContainEqual(
      expect.objectContaining({
        code: 'CUSTOM_FIELD_NUMBER_INVALID',
        field: FIELD,
      }),
    );
  });

  it('WHEN the API gets text for a number field THEN it answers 422 CUSTOM_FIELD_NUMBER_INVALID and stores nothing', async () => {
    const response = await request(suite.app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${suite.token}`)
      .send({
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Api',
        custom_fields: { laenge: '1.200' },
      })
      .expect(422);

    expect(response.body.code).toBe('CUSTOM_FIELD_NUMBER_INVALID');
    expect(await storedByLastName()).toEqual({});
  });

  it('WHEN the API gets numbers on create and update THEN they are read back from the database', async () => {
    const auth = { Authorization: `Bearer ${suite.token}` };
    const created = await request(suite.app.getHttpServer())
      .post('/api/customers')
      .set(auth)
      .send({
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: 'Numeric',
        custom_fields: { laenge: 1200 },
      })
      .expect(201);
    expect(await storedByLastName()).toMatchObject({
      Numeric: { laenge: 1200 },
    });

    await request(suite.app.getHttpServer())
      .patch(`/api/customers/${created.body.id}`)
      .set(auth)
      .send({ custom_fields: { laenge: 12.5 } })
      .expect(200);
    expect(await storedByLastName()).toMatchObject({
      Numeric: { laenge: 12.5 },
    });
  });
});
