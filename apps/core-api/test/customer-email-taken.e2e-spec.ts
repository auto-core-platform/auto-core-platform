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

/** AUT-4311: several customers of a tenant may share an e-mail; lookups never pick one silently or cross tenants. */
describe('Customers sharing an e-mail (e2e)', () => {
  let app: INestApplication;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantA: string;
  let tenantB: string;
  let tokenA: string;
  let tokenB: string;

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
    const auth = app.get<AuthService>(AuthService);
    const a = await createTestTenant(basePrisma, 'aut1238a');
    const b = await createTestTenant(basePrisma, 'aut1238b');
    tenantA = a.tenantId;
    tenantB = b.tenantId;
    tokenA = createTestAuthToken(auth, a);
    tokenB = createTestAuthToken(auth, b);
    prismaA = createTenantAwarePrisma(basePrisma, tenantA);
    prismaB = createTenantAwarePrisma(basePrisma, tenantB);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prismaA, tenantA);
    await cleanupTestTenantGraph(prismaB, tenantB);
    await teardownTestApp(app);
  });

  const post = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const patch = (token: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const EMAIL = 'petra.pendler@example.at';

  const lookup = (token: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get('/api/customers/duplicate-check')
      .query(query)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

  const ids = (body: { data: Array<{ id: string }> }) =>
    body.data.map((hit) => hit.id).sort();

  it('creates and edits onto a used address, and the lookup names the holders of this tenant only', async () => {
    const first = await post(tokenA, {
      first_name: 'Petra',
      last_name: 'Pendler',
      email: EMAIL,
    }).expect(201);
    const second = await post(tokenA, {
      first_name: 'Paul',
      last_name: 'Pendler',
      email: EMAIL,
    }).expect(201);
    const third = await post(tokenA, {
      first_name: 'Other',
      last_name: 'Person',
    }).expect(201);
    await patch(tokenA, third.body.id as string, { email: EMAIL }).expect(200);

    const all = await lookup(tokenA, { email: EMAIL.toUpperCase() });
    expect(ids(all.body)).toEqual(
      [first.body.id, second.body.id, third.body.id].sort(),
    );
    const edited = await lookup(tokenA, {
      email: EMAIL,
      exclude_id: third.body.id as string,
    });
    expect(ids(edited.body)).toEqual([first.body.id, second.body.id].sort());
    const otherTenant = await lookup(tokenB, { email: EMAIL });
    expect(otherTenant.body.data).toEqual([]);
  });

  it('merges one of two customers on an address into the other', async () => {
    const email = 'merge.familie@example.at';
    const source = await post(tokenA, {
      first_name: 'Mia',
      last_name: 'Merge',
      email,
    }).expect(201);
    const target = await post(tokenA, {
      first_name: 'Mia',
      last_name: 'Merge',
      email,
    }).expect(201);

    await request(app.getHttpServer())
      .post(`/api/customers/${source.body.id as string}/merge`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ targetCustomerId: target.body.id as string })
      .expect(200);

    const left = await lookup(tokenA, { email });
    expect(ids(left.body)).toEqual([target.body.id]);
  });
});
