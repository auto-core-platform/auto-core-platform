import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { InvoiceStatus } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const INVOICES = '/api/sales/invoices';
const NUMBER = 'RE-2026-0077';
const OTHER_NUMBER = 'RE-2026-0078';

const DAY_MS = 86_400_000;
/** One clock for the whole scenario: the invoice date is today (UTC), the other invoice's yesterday. */
const INVOICE_DAY = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS);
const daysFromInvoiceDay = (days: number) =>
  new Date(INVOICE_DAY.getTime() + days * DAY_MS);
const ISO_DAY = INVOICE_DAY.toISOString().slice(0, 10);
const GERMAN_DAY = ISO_DAY.split('-').reverse().join('.');

describe('Invoice list search (AUT-3331 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let bearer: string;
  let scopeContext: string;
  const tenantIds: string[] = [];

  /** RE-2026-0077 (Moser, with car and line) and RE-2026-0078 (Pichler) in a tenant of its own. */
  async function seedTenant(prefix: string) {
    const tenant = await createTestTenant(basePrisma, prefix);
    tenantIds.push(tenant.tenantId);
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const tenant_id = tenant.tenantId;
    const site_id = await resolveTestMainSiteId(basePrisma, tenant_id);
    const moser = await prisma.customer.create({
      data: { tenant_id, first_name: 'Gerhard', last_name: 'Moser' },
    });
    const pichler = await prisma.customer.create({
      data: { tenant_id, first_name: 'Stefan', last_name: 'Pichler' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2024,
        vin: 'WARRANTYDEMO00001',
        plate: 'W-12345AB',
        plate_normalized: 'W12345AB',
      },
    });
    const invoice = (invoice_number: string, customer_id: string) => ({
      tenant_id,
      site_id,
      customer_id,
      invoice_number,
      status: InvoiceStatus.FINALIZED,
      date: INVOICE_DAY,
      date_day: INVOICE_DAY,
      due_date: daysFromInvoiceDay(14),
      total_net: 100,
      total_tax: 20,
      total_gross: 120,
    });
    await prisma.invoice.create({
      data: {
        ...invoice(NUMBER, moser.id),
        vehicle_id: vehicle.id,
        items: {
          create: {
            tenant_id,
            description: 'Kindersitz montiert',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        },
      },
    });
    await prisma.invoice.create({
      data: {
        ...invoice(OTHER_NUMBER, pichler.id),
        date: daysFromInvoiceDay(-1),
        date_day: daysFromInvoiceDay(-1),
        total_gross: 1068,
      },
    });
    return tenant;
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const own = await seedTenant('inv-search');
    // Same data in a second tenant: it must never appear.
    await seedTenant('inv-search-other');
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), own, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await cleanupTestTenantGraph(
        createTenantAwarePrisma(basePrisma, tenantId),
        tenantId,
      );
    }
    await teardownTestApp(app, basePrisma);
  });

  const get = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(path)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);

  /** Numbers found by the cursor list, the offset list and the capped count: all three must agree. */
  async function search(term: string): Promise<string[]> {
    const numbers = (rows: { invoice_number: string }[]) =>
      rows.map((row) => row.invoice_number).sort();
    const cursor = await get(INVOICES, { pagination: 'cursor', search: term });
    const offset = await get(INVOICES, { search: term });
    const count = await get(`${INVOICES}/capped-count`, { search: term });
    const found = numbers(cursor.body.data);
    expect(numbers(offset.body)).toEqual(found);
    expect(count.body.count).toBe(found.length);
    return found;
  }

  it.each([
    NUMBER,
    '0077',
    're 2026 0077',
    'RE20260077',
    're-2026-0077',
    'WARRANTYDEMO00001',
    'O00001',
    GERMAN_DAY,
    ISO_DAY,
    'Kindersitz',
    'Gerhard Moser',
  ])('WHEN the search is %s THEN RE-2026-0077 is found', async (term) => {
    await expect(search(term)).resolves.toEqual([NUMBER]);
  });

  it.each([
    ['w12345ab', NUMBER],
    ['1.068,00', OTHER_NUMBER],
  ])('WHEN the search is %s THEN %s is found', async (term, number) => {
    await expect(search(term)).resolves.toEqual([number]);
  });

  it.each(['%', '_', '%%%', 'RE_2026'])(
    'WHEN the search is %s THEN it is no wildcard and nothing is found',
    async (term) => {
      await expect(search(term)).resolves.toEqual([]);
    },
  );

  it('WHEN nothing matches THEN the list is empty', async () => {
    await expect(search('Mosser')).resolves.toEqual([]);
  });

  it('WHEN "Mosser" is looked up for a suggestion THEN the customer Moser is offered', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/search/stream')
      .set('Authorization', bearer)
      .send({ q: 'Mosser', types: 'customer' })
      .expect(200);
    expect(response.text).toContain('Gerhard Moser');
    expect(response.text).not.toContain('Pichler');
  });
});
