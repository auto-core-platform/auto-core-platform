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
    'prisma/migrations/20270102130000_aut4346_retention_by_country/migration.sql',
  ),
  'utf8',
)
  .replace(/--.*$/gm, '')
  .split(';')
  .map((part) => part.trim())
  .filter((part) => part !== '' && part !== 'BEGIN' && part !== 'COMMIT');

// One fixture year for the whole spec: the migration never compares with today.
const YEAR = 2020;
/** The last day of the year `years` after the fixture year. */
const yearEnd = (years: number) => new Date(Date.UTC(YEAR + years, 11, 31));
/** Estimates are retained to the end of that day in Vienna (UTC+1 in winter). */
const viennaYearEnd = (years: number) =>
  new Date(Date.UTC(YEAR + years, 11, 31, 22, 59, 59, 999));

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
    // [doc_no, type, legal entity, expected years after the document year]
    const cases: [string, LegacyDocumentType, string | null, number][] = [
      ['AT-INV', 'INVOICE', at.id, 7],
      ['AT-ORD', 'SERVICE_ORDER', at.id, 7],
      ['DE-INV', 'INVOICE', de.id, 8],
      ['DE-CRD', 'CREDIT_MEMO', de.id, 8],
      ['DE-ORD', 'SERVICE_ORDER', de.id, 6],
      ['NONE-INV', 'INVOICE', null, 8],
      ['NONE-ORD', 'QUOTE', null, 7],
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
          doc_date: new Date(Date.UTC(YEAR, 5, 15)),
          currency: 'EUR',
          net_total: 10,
          vat_total: 2,
          gross_total: 12,
          payload_json: {},
          payload_sha256: '0'.repeat(64),
          retain_until: yearEnd(7),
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
        stored.map((d) => [d.doc_no, d.retain_until] as const),
      ),
    ).toEqual(
      Object.fromEntries(cases.map(([no, , , years]) => [no, yearEnd(years)])),
    );
    // The write-once trigger is active again afterwards.
    await expect(
      suite.prisma.legacyDocument.update({
        where: { id: stored[0].id },
        data: { retain_until: yearEnd(20) },
      }),
    ).rejects.toThrow(/write-once/);
  });

  /** An invoiced and a never converted estimate, sent in the fixture year by a company of the given country. */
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
    const version = async (suffix: string, retainUntil: Date) => {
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
          year: YEAR,
          estimate_number: `KV-${suffix}`,
        },
      });
      return suite.prisma.workshopEstimateVersion.create({
        data: {
          tenant_id: tenantId,
          estimate_id: estimate.id,
          version: 1,
          status: 'APPROVED',
          sent_at: new Date(Date.UTC(YEAR, 5, 1, 10)),
          retain_until: retainUntil,
        },
      });
    };
    const invoiced = await version('1', viennaYearEnd(7));
    const neverConverted = await version('2', viennaYearEnd(3));
    return async () => {
      const rows = await suite.prisma.workshopEstimateVersion.findMany({
        where: { tenant_id: tenantId },
      });
      return [invoiced, neverConverted].map(
        (v) => rows.find((r) => r.id === v.id)?.retain_until,
      );
    };
  }

  it('WHEN a German order was invoiced THEN its sent estimate is kept one year longer', async () => {
    const retained = await sendEstimates('DE');

    await migrate();

    expect(await retained()).toEqual([viennaYearEnd(8), viennaYearEnd(3)]);
  });

  it('WHEN an Austrian order was invoiced THEN its sent estimate keeps its date', async () => {
    const retained = await sendEstimates('AT');

    await migrate();

    expect(await retained()).toEqual([viennaYearEnd(7), viennaYearEnd(3)]);
  });
});
