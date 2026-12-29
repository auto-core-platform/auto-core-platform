import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Part = { catalogItemId: string | null; supplierPartNumber: string };

describe('Part search on the workshop order (AUT-4055, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let orderId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const base = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(base);
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);

    const { tenantId } = tenant;
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2019,
        vin: 'WAUZZZ8K9KA405500',
      },
    });
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Test', last_name: 'Kunde' },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        order_number: 'WO-AUT-4055',
        vehicle_id: vehicle.id,
        customer_id: customer.id,
      },
    });
    orderId = order.id;

    const hella = await prisma.brand.create({
      data: { tenant_id: tenantId, name: 'Hella', normalized_name: 'hella' },
    });
    const part = (
      sku: string,
      name: string,
      more: { brand_id?: number; ean?: string; oem_numbers?: string[] } = {},
    ) =>
      prisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku,
          name,
          retail_price: 10,
          ...more,
        },
      });
    await part('BP-1026-HEL', 'Bremsbeläge vorne', { brand_id: hella.id });
    await part('OF-1043-MAN', 'Ölfilter', { ean: '4006381333931' });
    await part('OF-2000-AUD', 'Filtereinsatz', {
      oem_numbers: ['06J 115 403 C'],
    });
    // More hits for "1031" than the list shows; all sort before the exact number.
    for (let i = 0; i < 25; i++) {
      await part(`A-1031-${String(i).padStart(2, '0')}`, `Dichtring ${i}`);
    }
    await part('Z-1031', 'Dichtung', { brand_id: hella.id });
    await part('1031', 'Dichtsatz');

    // The same numbers in another tenant must never show up.
    const other = await createTestTenant(base);
    await createTenantAwarePrisma(base, other.tenantId).catalogItem.create({
      data: {
        tenant_id: other.tenantId,
        sku: 'BP-1026-FOREIGN',
        name: 'Bremsbeläge vorne',
        ean: '4006381333931',
        retail_price: 10,
      },
    });
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const search = async (q: string): Promise<string[]> => {
    const res = await request(app.getHttpServer())
      .get('/api/catalog/search')
      .query({ q, workshopOrderId: orderId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (res.body.parts as Part[]).map((part) => part.supplierPartNumber);
  };

  it.each([
    ['BP-1026', 'BP-1026-HEL'],
    ['bp1026', 'BP-1026-HEL'],
    ['BP 1026', 'BP-1026-HEL'],
    ['of 1043', 'OF-1043-MAN'],
    ['06J115403C', 'OF-2000-AUD'],
    ['Hella 1026', 'BP-1026-HEL'],
    ['4006381333931', 'OF-1043-MAN'],
    ['Olfilter', 'OF-1043-MAN'],
  ])('WHEN "%s" is typed THEN %s is the only hit', async (q, sku) => {
    await expect(search(q)).resolves.toEqual([sku]);
  });

  it('WHEN an exact number has more lookalikes than the limit THEN it is on top', async () => {
    const hits = await search('1031');

    expect(hits[0]).toBe('1031');
    expect(hits).toHaveLength(20);
  });

  it('WHEN nothing matches THEN the parts list is empty', async () => {
    await expect(search('Zahnriemen')).resolves.toEqual([]);
  });

  it('WHEN "Bremsbelege" is mistyped THEN the search behind "Meinten Sie" offers the part of this tenant', async () => {
    await expect(search('Bremsbelege')).resolves.toEqual([]);

    const res = await request(app.getHttpServer())
      .post('/api/search/stream')
      .send({ q: 'Bremsbelege', types: 'part' })
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.on('data', (chunk: Buffer) => (text += chunk.toString()));
        response.on('end', () => done(null, text));
      })
      .expect(200);
    const body = res.body as unknown as string;

    expect(body.match(/Bremsbeläge vorne/g)).toHaveLength(1);
    expect(body).not.toContain('FOREIGN');
  });
});
