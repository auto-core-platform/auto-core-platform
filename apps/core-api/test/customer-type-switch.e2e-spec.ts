import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

/** AUT-2672: a company turned private keeps no company name or UID; list and detail show the person name. */
describe('Customer type switch and plausibility (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    const basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut2672');
    tenantId = tenant.tenantId;
    authToken = createTestAuthToken(app.get<AuthService>(AuthService), tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const api = () => request(app.getHttpServer());
  const auth = { Authorization: '' };

  const createCompany = async () => {
    const response = await api()
      .post('/api/customers')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        type: 'COMPANY',
        company_name: 'Pilot GmbH',
        first_name: 'Max',
        last_name: 'Muster',
        vat_id: 'ATU12345678',
        address_country: 'AT',
        address_zip: '1010',
      })
      .expect(201);
    return response.body.id as string;
  };

  it('clears company name and UID on COMPANY -> PRIVATE; list and detail show the person', async () => {
    auth.Authorization = `Bearer ${authToken}`;
    const id = await createCompany();

    const patched = await api()
      .patch(`/api/customers/${id}`)
      .set(auth)
      .send({ type: 'PRIVATE' })
      .expect(200);
    expect(patched.body).toMatchObject({
      type: 'PRIVATE',
      company_name: null,
      vat_id: null,
      first_name: 'Max',
      last_name: 'Muster',
    });

    const list = await api()
      .get('/api/customers')
      .query({ search: 'Muster' })
      .set(auth)
      .expect(200);
    const row = (list.body.data as Array<Record<string, unknown>>).find(
      (customer) => customer.id === id,
    );
    expect(row).toMatchObject({ company_name: null, vat_id: null });

    const detail = await api()
      .get(`/api/customers/${id}`)
      .set(auth)
      .expect(200);
    expect(detail.body).toMatchObject({ company_name: null, vat_id: null });
  });

  it('refuses a bad country or AT zip with the field and leaves the customer unchanged', async () => {
    auth.Authorization = `Bearer ${authToken}`;
    const id = await createCompany();

    const country = await api()
      .patch(`/api/customers/${id}`)
      .set(auth)
      .send({ address_country: 'XX' })
      .expect(400);
    expect(country.body.field_issues).toEqual([
      { field: 'address_country', code: 'invalid_country' },
    ]);
    const zip = await api()
      .patch(`/api/customers/${id}`)
      .set(auth)
      .send({ address_zip: 'ABCD' })
      .expect(400);
    expect(zip.body.field_issues).toEqual([
      { field: 'address_zip', code: 'invalid_zip' },
    ]);
    const name = await api()
      .patch(`/api/customers/${id}`)
      .set(auth)
      .send({ first_name: 'Max\nMuster' })
      .expect(400);
    expect(name.body.field_issues).toEqual([
      { field: 'first_name', code: 'invalid_single_line' },
    ]);

    const stored = await prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
      select: { address_country: true, address_zip: true, first_name: true },
    });
    expect(stored).toEqual({
      address_country: 'AT',
      address_zip: '1010',
      first_name: 'Max',
    });
  });
});
