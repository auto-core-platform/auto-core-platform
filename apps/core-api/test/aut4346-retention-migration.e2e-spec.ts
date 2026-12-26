import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LegacyDocumentType, LegalEntityCountry } from '@prisma/client';
import {
  LEGACY_DOC_MAPPING,
  legacyDocRecord,
} from '../src/import/legacy-document-import.fixture.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import {
  createTenantAwarePrisma,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-legacy';
const STATEMENTS = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20270101130000_aut4346_retention_by_country/migration.sql',
  ),
  'utf8',
)
  .replace(/--.*$/gm, '')
  .split(';')
  .map((part) => part.trim())
  .filter((part) => part !== '' && part !== 'BEGIN' && part !== 'COMMIT');

const day = (value: Date | null) => value?.toISOString().slice(0, 10);

describe('AUT-4346 retention recalculation migration (e2e)', () => {
  const suite = setupImportE2eSuite('aut4346-retention');
  const docs = createImportTestClient(suite, {
    entityType: 'LEGACY_INVOICE',
    sourceSystem: SOURCE,
    headers: Object.keys(LEGACY_DOC_MAPPING),
    auditEntityTypes: ['LegacyDocument'],
  });

  const migrate = () =>
    suite.basePrisma.$transaction(async (tx) => {
      for (const sql of STATEMENTS) await tx.$executeRawUnsafe(sql);
    });

  const addEntity = (country: LegalEntityCountry) =>
    suite.prisma.legalEntity.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: `Synthetic ${country}`,
        country_iso: country,
      },
    });

  async function importJobId() {
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic',
      },
    });
    const job = await docs.dryRun([legacyDocRecord()]);
    return job.id;
  }

  it('WHEN documents were imported with year + 7 THEN DE and unknown companies are recalculated by type', async () => {
    const jobId = await importJobId();
    const at = await addEntity('AT');
    const de = await addEntity('DE');
    // [doc_no, type, legal entity, expected retain_until of a 2020 document]
    const cases: [string, LegacyDocumentType, string | null, string][] = [
      ['AT-INV', 'INVOICE', at.id, '2027-12-31'],
      ['AT-ORD', 'SERVICE_ORDER', at.id, '2027-12-31'],
      ['DE-INV', 'INVOICE', de.id, '2028-12-31'],
      ['DE-CRD', 'CREDIT_MEMO', de.id, '2028-12-31'],
      ['DE-ORD', 'SERVICE_ORDER', de.id, '2026-12-31'],
      ['NONE-INV', 'INVOICE', null, '2028-12-31'],
      ['NONE-ORD', 'QUOTE', null, '2027-12-31'],
    ];
    for (const [docNo, docType, entityId] of cases) {
      await suite.prisma.legacyDocument.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          legal_entity_id: entityId,
          source_system: SOURCE,
          external_id: docNo,
          doc_type: docType,
          origin: 'SOURCE',
          doc_no: docNo,
          doc_date: new Date('2020-06-15T00:00:00.000Z'),
          currency: 'EUR',
          net_total: 10,
          vat_total: 2,
          gross_total: 12,
          payload_json: {},
          payload_sha256: '0'.repeat(64),
          retain_until: new Date('2027-12-31T00:00:00.000Z'),
          import_job_id: jobId,
        },
      });
    }

    await migrate();

    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(
      Object.fromEntries(
        stored.map((d) => [d.doc_no, day(d.retain_until)] as const),
      ),
    ).toEqual(Object.fromEntries(cases.map(([no, , , until]) => [no, until])));
    // The write-once trigger is active again afterwards.
    await expect(
      suite.prisma.legacyDocument.update({
        where: { id: stored[0].id },
        data: { retain_until: new Date('2040-12-31T00:00:00.000Z') },
      }),
    ).rejects.toThrow(/write-once/);
  });

  /** An invoiced and a never converted estimate, sent in 2026 by a company of the given country. */
  async function sendEstimates(country_iso: LegalEntityCountry) {
    const tenantId = suite.tenant.tenantId;
    const siteId = await resolveTestMainSiteId(suite.basePrisma, tenantId);
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
    });
    await suite.prisma.legalEntity.updateMany({
      where: { id: site.legal_entity_id, tenant_id: tenantId },
      data: { country_iso },
    });
    const customer = await suite.prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Synthetic',
        last_name: 'Customer',
        email: 'synthetic.a4346@example.com',
      },
    });
    const vehicle = await suite.prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2019,
        plate: 'W-4346AA',
        customer_id: customer.id,
      },
    });
    const version = async (suffix: string, retainUntil: string) => {
      const order = await suite.prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-${suffix}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
        },
      });
      const estimate = await suite.prisma.workshopEstimate.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          site_id: siteId,
          year: 2026,
          estimate_number: `KV-${suffix}`,
        },
      });
      return suite.prisma.workshopEstimateVersion.create({
        data: {
          tenant_id: tenantId,
          estimate_id: estimate.id,
          version: 1,
          status: 'APPROVED',
          sent_at: new Date('2026-06-01T10:00:00.000Z'),
          retain_until: new Date(retainUntil),
        },
      });
    };
    const invoiced = await version('1', '2033-12-31T22:59:59.999Z');
    const neverConverted = await version('2', '2029-12-31T22:59:59.999Z');
    return async () => {
      const rows = await suite.prisma.workshopEstimateVersion.findMany({
        where: { tenant_id: tenantId },
      });
      return [invoiced, neverConverted].map((v) =>
        rows.find((r) => r.id === v.id)?.retain_until?.toISOString(),
      );
    };
  }

  it('WHEN a German order was invoiced THEN its sent estimate is kept one year longer', async () => {
    const retained = await sendEstimates('DE');

    await migrate();

    expect(await retained()).toEqual([
      '2034-12-31T22:59:59.999Z',
      '2029-12-31T22:59:59.999Z',
    ]);
  });

  it('WHEN an Austrian order was invoiced THEN its sent estimate keeps its date', async () => {
    const retained = await sendEstimates('AT');

    await migrate();

    expect(await retained()).toEqual([
      '2033-12-31T22:59:59.999Z',
      '2029-12-31T22:59:59.999Z',
    ]);
  });
});
