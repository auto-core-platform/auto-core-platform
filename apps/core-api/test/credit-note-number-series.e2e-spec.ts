import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { calendarYearInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
  type SalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import {
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261226090000_aut2948_credit_note_series_per_legal_entity/migration.sql',
  ),
  'utf8',
);

describe('AUT-2948 credit note number series per legal entity (e2e)', () => {
  let suite: SalesInvoiceSuite;
  let mainSiteId: string;
  let secondSiteId: string;
  let secondEntityId: string;
  const originalWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;
  // The credit date is today's, so the series year is today's in the site time zone.
  const year = calendarYearInTimeZone(new Date());
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
  }).format(new Date());

  const http = () => request(suite.app.getHttpServer());
  const auth = () => `Bearer ${suite.authToken}`;
  const get = (url: string) => http().get(url).set('Authorization', auth());
  const patchSettings = (body: object, legalEntityId?: string) =>
    http()
      .patch('/api/finance/settings')
      .query(legalEntityId ? { legal_entity_id: legalEntityId } : {})
      .set('Authorization', auth())
      .send(body);
  const useSite = (siteId: string) =>
    http()
      .patch('/api/me/active-site')
      .set('Authorization', auth())
      .send({ siteId })
      .expect(200);

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    suite = await createSalesInvoiceSuite();
    await seedSecondCompany();
  });

  afterAll(async () => {
    if (originalWriterFlag === undefined)
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    else process.env.INVOICE_BRANDING_WRITER_ENABLED = originalWriterFlag;
    await useSite(mainSiteId);
    await suite.prisma.creditNoteItem.deleteMany();
    await suite.prisma.creditNote.deleteMany();
    await suite.prisma.creditNoteSequence.deleteMany();
    await disposeSalesInvoiceSuite(suite);
  });

  /** "Autohaus Süd GmbH" with its own site, seller data, accounting profile and stock. */
  async function seedSecondCompany() {
    const { prisma, tenantId, legalEntityId, catalogItemId } = suite;
    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    mainSiteId = main.id;
    const entity = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Autohaus Süd GmbH',
        country_iso: 'AT',
        address_street: 'Südgasse 2',
        address_zip: '8010',
        address_city: 'Graz',
        vat_id: 'ATU87654321',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    secondEntityId = entity.id;
    // The same accounting setup as the first company, which the suite seeded.
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    });
    await prisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: entity.id,
        profile_code: profile.profile_code,
        format_version: profile.format_version,
        advisor_number: profile.advisor_number,
        client_number: profile.client_number,
        account_length: profile.account_length,
        default_debtor_account: profile.default_debtor_account,
        mapping_rules: profile.mapping_rules as Prisma.InputJsonValue,
      },
    });
    const site = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: entity.id,
        code: 'GRZ',
        name: 'Graz',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    secondSiteId = site.id;
    const member = await prisma.siteMembership.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: member.user_id,
        site_id: site.id,
      },
    });
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        code: 'GRZ-LAGER',
        name: 'Lager Graz',
        type: 'warehouse',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItemId,
        site_id: site.id,
        location_id: location.id,
        quantity_on_hand: 100,
      },
    });
  }

  async function issueInvoice(siteId: string) {
    await useSite(siteId);
    const order = await http()
      .post('/api/sales-orders')
      .set('Authorization', auth())
      .send({
        customer_id: suite.customerId,
        items: [
          {
            catalog_item_id: suite.catalogItemId,
            description: 'Brake pad',
            quantity: 1,
            unit_price: 20,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const draft = await http()
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set('Authorization', auth())
      .expect(201);
    return (
      await http()
        .put(`/api/sales/invoices/${draft.body.id}/finalize`)
        .set('Authorization', auth())
        .expect(200)
    ).body as { id: string; invoice_number: string };
  }

  async function draftCredit(siteId: string) {
    const invoice = await issueInvoice(siteId);
    const draft = await http()
      .post(`/api/invoices/${invoice.id}/credit-notes`)
      .set('Authorization', auth())
      .send({ date: today, reason: 'Return', mode: 'FULL' })
      .expect(201);
    return draft.body.id as string;
  }

  const finalizeCredit = (id: string) =>
    http()
      .post(`/api/credit-notes/${id}/finalize`)
      .set('Authorization', auth())
      .send({ expectedVersion: 1, idempotencyKey: `aut2948-${id}` });

  async function creditAt(siteId: string): Promise<string> {
    const id = await draftCredit(siteId);
    const response = await finalizeCredit(id).expect(201);
    return response.body.creditNumber as string;
  }

  it('WHEN both companies finalize their first credit note THEN each starts its own GS series and the second gets GS2-', async () => {
    await expect(creditAt(mainSiteId)).resolves.toBe(`GS-${year}-0001`);
    await expect(creditAt(secondSiteId)).resolves.toBe(`GS2-${year}-0001`);
    await expect(creditAt(mainSiteId)).resolves.toBe(`GS-${year}-0002`);
    await expect(creditAt(secondSiteId)).resolves.toBe(`GS2-${year}-0002`);
  });

  it('WHEN credit notes of one company finalize in parallel THEN the numbers are unique and gapless', async () => {
    const drafts: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      drafts.push(await draftCredit(secondSiteId));
    }

    const responses = await Promise.all(drafts.map(finalizeCredit));

    expect(responses.map((response) => response.status)).toEqual(
      Array(5).fill(201),
    );
    const numbers = responses
      .map((response) => response.body.creditNumber as string)
      .sort();
    expect(numbers).toEqual([3, 4, 5, 6, 7].map((n) => `GS2-${year}-000${n}`));
  });

  it('WHEN a prefix is saved THEN settings preview the next number and the next credit note uses it', async () => {
    const before = await get(
      `/api/finance/settings?legal_entity_id=${secondEntityId}`,
    ).expect(200);
    expect(before.body).toMatchObject({
      credit_note_prefix: 'GS2-{YYYY}-',
      next_credit_note_number: 8,
      next_credit_note_number_without_year: 1,
    });

    const saved = await patchSettings(
      { credit_note_prefix: ' AS-GS-{YYYY}- ' },
      secondEntityId,
    ).expect(200);
    expect(saved.body).toMatchObject({
      credit_note_prefix: 'AS-GS-{YYYY}-',
      next_credit_note_number: 8,
    });

    await expect(creditAt(secondSiteId)).resolves.toBe(`AS-GS-${year}-0008`);
  });

  it('WHEN searching the own prefix THEN the credit note is found', async () => {
    await useSite(secondSiteId);
    const response = await get('/api/search')
      .query({ q: `AS-GS-${year}-0008` })
      .expect(200);

    expect(JSON.stringify(response.body)).toContain(
      `"title":"AS-GS-${year}-0008"`,
    );
  });

  it('WHEN a prefix is invalid, shared or leads into issued numbers THEN it is rejected with its code', async () => {
    const invalid = await patchSettings({ credit_note_prefix: 'G S' }).expect(
      400,
    );
    expect(invalid.body.code).toBe('CREDIT_NOTE_PREFIX_INVALID');

    for (const prefix of ['AS-GS-{YYYY}-', 'RE-{YYYY}-']) {
      const shared = await patchSettings(
        { credit_note_prefix: prefix },
        suite.legalEntityId,
      ).expect(409);
      expect(shared.body.code).toBe('CREDIT_NOTE_PREFIX_IN_USE');
    }

    const invoiceSide = await patchSettings({
      invoice_prefix: 'GS-{YYYY}-',
    }).expect(409);
    expect(invoiceSide.body.code).toBe('INVOICE_PREFIX_USED_BY_CREDIT_NOTES');

    // One save with the same new prefix for both series: neither value is stored yet.
    const both = await patchSettings(
      { invoice_prefix: 'XY-{YYYY}-', credit_note_prefix: 'XY-{YYYY}-' },
      suite.legalEntityId,
    ).expect(409);
    expect(both.body.code).toBe('CREDIT_NOTE_PREFIX_IN_USE');
    await expect(
      suite.prisma.legalEntityFinanceSettings.count({
        where: {
          tenant_id: suite.tenantId,
          OR: [
            { invoice_prefix: 'XY-{YYYY}-' },
            { credit_note_prefix: 'XY-{YYYY}-' },
          ],
        },
      }),
    ).resolves.toBe(0);

    // The second company gave GS2- up; its issued numbers stay taken for the first one.
    const taken = await patchSettings(
      { credit_note_prefix: 'GS2-{YYYY}-' },
      suite.legalEntityId,
    ).expect(409);
    expect(taken.body).toMatchObject({
      code: 'CREDIT_NOTE_NUMBER_ALREADY_USED',
      takenNumber: `GS2-${year}-0003`,
      nextFreeNumber: '8',
    });
    await expect(creditAt(mainSiteId)).resolves.toBe(`GS-${year}-0003`);
  });

  it('WHEN a technician or a foreign tenant legal entity is used THEN the prefix is not changed', async () => {
    const technician = await createRoleBearer(
      suite.app,
      suite.basePrisma,
      {
        tenantId: suite.tenantId,
        firebaseUid: '',
        email: '',
        role: TenantMemberRole.ADMIN,
      },
      mainSiteId,
      TenantMemberRole.TECH,
    );
    await http()
      .patch('/api/finance/settings')
      .set('Authorization', `Bearer ${technician}`)
      .send({ credit_note_prefix: 'XX-' })
      .expect(403);

    const other = await createTestTenant(suite.basePrisma, 'aut2948-other');
    await http()
      .patch('/api/finance/settings')
      .query({ legal_entity_id: suite.legalEntityId })
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(suite.app.get(AuthService), other)}`,
      )
      .send({ credit_note_prefix: 'XX-' })
      .expect(404);

    const rows = await suite.prisma.legalEntityFinanceSettings.findMany({
      where: { credit_note_prefix: 'XX-' },
    });
    expect(rows).toEqual([]);
  });

  it('WHEN the migration runs THEN the running CN circle continues at the primary company without duplicates', async () => {
    // The statements run against a copy of the pre-migration tables in a schema of their own.
    const statements = MIGRATION_SQL.replace(/^--.*$/gm, '')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    const rollback = new Error('rollback');
    let result: unknown;
    await suite.basePrisma
      .$transaction(async (tx) => {
        for (const statement of [
          'CREATE SCHEMA aut2948_migration',
          'SET LOCAL search_path TO aut2948_migration',
          'CREATE TABLE "legal_entities" ("id" TEXT, "tenant_id" TEXT, "createdAt" TIMESTAMP)',
          'CREATE TABLE "legal_entity_finance_settings" ("tenant_id" TEXT, "legal_entity_id" TEXT)',
          'CREATE TABLE "credit_note_sequences" ("tenant_id" TEXT, "year" INT, "current" INT)',
          'CREATE UNIQUE INDEX "credit_note_sequences_tenant_id_year_key" ON "credit_note_sequences"("tenant_id", "year")',
          // Only the order of the creation times matters: 'old' is the primary company of t1.
          `INSERT INTO "legal_entities" VALUES ('old', 't1', now() - interval '1 day'), ('new', 't1', now()), ('solo', 't2', now())`,
          `INSERT INTO "legal_entity_finance_settings" VALUES ('t1', 'old'), ('t1', 'new'), ('t2', 'solo')`,
          `INSERT INTO "credit_note_sequences" VALUES ('t1', 2026, 33)`,
          ...statements,
        ]) {
          await tx.$executeRawUnsafe(statement);
        }
        result = {
          prefixes: await tx.$queryRawUnsafe(
            'SELECT "legal_entity_id" AS entity, "credit_note_prefix" AS prefix FROM "legal_entity_finance_settings" ORDER BY 1',
          ),
          sequences: await tx.$queryRawUnsafe(
            'SELECT "legal_entity_id" AS entity, "current" FROM "credit_note_sequences"',
          ),
        };
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });

    expect(result).toEqual({
      prefixes: [
        { entity: 'new', prefix: 'CN2-{YYYY}-' },
        { entity: 'old', prefix: 'CN-{YYYY}-' },
        { entity: 'solo', prefix: 'GS-{YYYY}-' },
      ],
      sequences: [{ entity: 'old', current: 33 }],
    });
  });
});
