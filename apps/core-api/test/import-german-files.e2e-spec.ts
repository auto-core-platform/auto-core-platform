import type { ImportEntityType } from '@prisma/client';
import request from 'supertest';
import { getImportTemplate } from '../src/import/import-entity-type.registry.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import {
  createTenantAwarePrisma,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-german';

/** Field key to the German column of the downloadable template. */
function germanColumns(entityType: ImportEntityType) {
  const template = getImportTemplate(entityType);
  const headers = template.csv_header.split(';');
  return {
    headers,
    mapping: Object.fromEntries(
      template.fields.map((field, index) => [field.key, headers[index]]),
    ),
  };
}

function germanDay(isoDay: string): string {
  const [year, month, day] = isoDay.split('-');
  return `${day}.${month}.${year}`;
}

function daysAgo(days: number): string {
  const date = new Date(`${viennaIsoDay(new Date())}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

describe('German export files (AUT-3481, e2e)', () => {
  const suite = setupImportE2eSuite('aut3481-german');
  const client = (
    entityType: ImportEntityType,
    columns = germanColumns(entityType),
  ) =>
    createImportTestClient(suite, {
      entityType,
      sourceSystem: SOURCE,
      auditEntityTypes: [],
      ...columns,
    });

  const parts = client('PART');
  const vendors = client('VENDOR');
  const tyreSets = client('TYRE_SET');
  const customers = client('CUSTOMER');

  beforeEach(async () => {
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic German Export',
      },
    });
  });

  it('imports parts with German amounts and units, and reports an unreadable price', async () => {
    const part = {
      'Teile-Nr': 'T-1',
      Artikelnummer: 'MU-1',
      Bezeichnung: 'Ölfilter',
      Einheit: 'Stk',
      'Einkaufspreis netto': '12,50',
      'Verkaufspreis netto': '1.234,56',
    };
    const job = await parts.dryRun([
      part,
      {
        ...part,
        'Teile-Nr': 'T-2',
        Artikelnummer: 'MU-2',
        Einheit: 'Liter',
        'Verkaufspreis netto': '1.200',
      },
      {
        ...part,
        'Teile-Nr': 'T-3',
        Artikelnummer: 'MU-3',
        'Verkaufspreis netto': 'auf Anfrage',
      },
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 1 });
    await parts.applyJob(job.id);

    const items = await suite.prisma.catalogItem.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { sku: 'asc' },
    });
    expect(
      items.map((item) => [
        item.sku,
        item.unit,
        Number(item.cost_price),
        Number(item.retail_price),
      ]),
    ).toEqual([
      ['MU-1', 'pcs', 12.5, 1234.56],
      ['MU-2', 'l', 12.5, 1200],
    ]);
  });

  it('reports in the dry run what apply would refuse (AUT-3487)', async () => {
    const part = (no: string, unit = 'Stk') => ({
      'Teile-Nr': `E-${no}`,
      Artikelnummer: no,
      Bezeichnung: 'Ölfilter',
      Einheit: unit,
      'Verkaufspreis netto': '10',
    });
    const created = await parts.dryRun([
      part('T-1'),
      { ...part('t-1'), 'Teile-Nr': 'E-other' },
      part('U-1', '100'),
    ]);
    expect(created.totals).toMatchObject({ create: 2, error: 1 });
    expect(await parts.rowsOf(created.id)).toMatchObject([
      { errors: [], warnings: [] },
      { errors: [{ code: 'IMPORT_DUPLICATE_SKU_IN_FILE', field: 'sku' }] },
      { warnings: [{ code: 'IMPORT_UNKNOWN_UNIT', field: 'unit' }] },
    ]);
    const applied = await parts.applyJob(created.id);
    expect(applied.totals).toMatchObject({ create: 2, error: 1 });

    const stocked = await suite.prisma.catalogItem.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, sku: 'T-1' },
    });
    const location = await suite.prisma.storageLocation.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        site_id: await resolveTestMainSiteId(
          suite.basePrisma,
          suite.tenant.tenantId,
        ),
        name: 'Fach 1',
        code: 'F1',
        type: 'bin',
      },
    });
    await suite.prisma.inventoryStock.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        catalog_item_id: stocked.id,
        site_id: location.site_id,
        location_id: location.id,
        quantity_on_hand: 3,
      },
    });

    // "Stück" is the stored "pcs"; litres are another unit.
    const sameUnit = await parts.dryRun(
      [{ ...part('T-1', 'Stück'), 'Verkaufspreis netto': '11' }],
      { update_existing: true },
    );
    expect(sameUnit.totals).toMatchObject({ update: 1, error: 0 });

    const update = await parts.dryRun(
      [part('T-1', 'Liter'), { ...part('U-1'), 'Verkaufspreis netto': '12' }],
      { update_existing: true },
    );
    expect(update.totals).toMatchObject({ update: 1, error: 1 });
    expect((await parts.rowsOf(update.id))[0]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'CATALOG_ITEM_UNIT_LOCKED', field: 'unit' }],
    });
    expect(await parts.errorsCsv(update.id)).toContain('Einheit gesperrt');
    const updated = await parts.applyJob(update.id);
    expect(updated.totals).toMatchObject({ update: 1, error: 1 });
  });

  it('imports a supplier with a German country and a comma brand list', async () => {
    for (const name of ['VW', 'Audi']) {
      await suite.prisma.brand.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          name,
          normalized_name: name.toLowerCase(),
        },
      });
    }
    const vendor = {
      'Lieferanten-Nr': 'L-1',
      Name: 'Muster Teilehandel',
      Kontonummer: '70001',
      Land: 'Deutschland',
      'Unterstützte Marken': 'VW, Audi',
    };
    const job = await vendors.dryRun([
      vendor,
      {
        ...vendor,
        'Lieferanten-Nr': 'L-2',
        Kontonummer: '70002',
        Land: 'Atlantis',
      },
    ]);
    expect(job.totals).toMatchObject({ create: 1, error: 1 });
    await vendors.applyJob(job.id);

    const [stored] = await suite.prisma.vendor.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      include: { supportedBrands: { orderBy: { name: 'asc' } } },
    });
    expect(stored.address_country).toBe('DE');
    expect(stored.supportedBrands.map((brand) => brand.name)).toEqual([
      'Audi',
      'VW',
    ]);
  });

  it('imports only usable customer country, e-mail and phone values (AUT-3489)', async () => {
    const customer = {
      'Kunden-Nr': 'K-1',
      Vorname: 'Max',
      Nachname: 'Muster',
      'E-Mail': 'max@example.com',
      Telefon: '01 2345678',
      Land: 'D',
    };
    const job = await customers.dryRun([
      customer,
      {
        ...customer,
        'Kunden-Nr': 'K-2',
        Vorname: 'Erika',
        'E-Mail': 'keineemail',
        Telefon: 'kein telefon',
        Land: 'XX',
      },
      {
        'Kunden-Nr': 'K-3',
        Typ: 'GmbH',
        Firmenname: 'Muster Bau GmbH',
        Land: 'Schweiz',
      },
    ]);
    expect(job.totals).toMatchObject({ create: 3, error: 0 });
    await customers.applyJob(job.id);

    const stored = await suite.prisma.customer.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    const byFirst = (name: string) =>
      stored.find((entry) => entry.first_name === name);
    expect(byFirst('Max')).toMatchObject({
      email: 'max@example.com',
      phone: '01 2345678',
      address_country: 'DE',
    });
    // An unknown country is read like an empty cell: the company's country applies.
    expect(byFirst('Erika')).toMatchObject({
      email: null,
      phone: null,
      address_country: 'AT',
    });
    expect(byFirst('')).toMatchObject({
      type: 'COMPANY',
      company_name: 'Muster Bau GmbH',
      address_country: 'CH',
    });
  });

  it('imports a tyre set with German words, German days and wheel columns', async () => {
    const custJob = await customers.dryRun([
      { 'Kunden-Nr': 'K-1', Vorname: 'Max', Nachname: 'Muster' },
    ]);
    await customers.applyJob(custJob.id);
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code: 'MAIN' },
    });
    const storedSince = daysAgo(30);
    const set = {
      'Reifensatz-Nr': 'R-1',
      'Kunden-Nr': 'K-1',
      'Standort-Code': site.code,
      'Lagerplatz-Bezeichnung': 'A-01',
      Bezeichnung: 'Winterräder',
      Saison: 'Winter',
      Anzahl: '4',
      Felgentyp: 'Alu',
      Lagerstatus: 'Eingelagert',
      'Eingelagert seit': germanDay(storedSince),
      'Profiltiefe VL': '6,5',
      'DOT VL': '1024',
    };
    const job = await tyreSets.dryRun([
      set,
      { ...set, 'Reifensatz-Nr': 'R-2', Saison: 'Frühling' },
    ]);
    expect(job.totals).toMatchObject({ create: 1, error: 1 });
    await tyreSets.applyJob(job.id);

    const stored = await suite.prisma.tyreSet.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      season: 'WINTER',
      rim_type: 'ALLOY',
      status: 'IN_STORAGE',
      tread_depth_mm_json: { FL: 6.5 },
      dot_codes: ['1024'],
      stored_since: new Date(`${storedSince}T00:00:00.000Z`),
    });
  });

  it('refuses a file with an unclosed quote and names the line', async () => {
    const response = await request(suite.app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${suite.token}`)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', SOURCE)
      .field('mapping', JSON.stringify(germanColumns('CUSTOMER').mapping))
      .attach(
        'file',
        Buffer.from('Kunden-Nr;Vorname;Nachname\nK-1;"Jörg;Groß\nK-2;A;B\n'),
        'synthetic-import.csv',
      )
      .expect(400);

    expect(response.body).toMatchObject({
      code: 'IMPORT_CSV_UNCLOSED_QUOTE',
      line: 2,
    });
    expect(
      await suite.prisma.importJob.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(0);
  });

  it('warns on each row with too few or too many columns', async () => {
    const job = await customers.dryRun(
      Buffer.from(
        'Kunden-Nr;Vorname;Nachname\nK-1;Max;Muster\nK-2;Max\nK-3;"Max\nMoritz";Muster;extra\n',
      ),
    );

    expect(job.totals).toMatchObject({ rows: 3 });
    const rows = await customers.rowsOf(job.id);
    expect(
      rows.map((row) =>
        row.warnings
          .filter((issue) => issue.code === 'IMPORT_CSV_COLUMN_COUNT')
          .map((issue) => issue.params),
      ),
    ).toEqual([
      [],
      [{ actual: '2', expected: '3' }],
      [{ actual: '4', expected: '3' }],
    ]);
  });
});
