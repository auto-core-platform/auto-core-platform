import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../../src/common/index.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createSiteMemberBearer,
  resolveTestMainSiteId,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from '../tenant-test-utils.js';
import { bankFixture } from './bank-reconciliation-fixture.js';

/** The app with one tenant, bank reconciliation switched on and a bearer per role under test. */
export async function startBankApp(slug: string) {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = module.createNestApplication();
  app.setGlobalPrefix('api').useGlobalPipes(createGlobalValidationPipe());
  await app.init();
  const base = app.get(PrismaService);
  const auth = app.get(AuthService);
  const tenant = await createTestTenant(base, slug);
  const { tenantId } = tenant;
  const prisma = createTenantAwarePrisma(base, tenantId);
  const fixture = await bankFixture(prisma, tenantId);
  await fixture.enable(true);
  return {
    app,
    base,
    prisma,
    fixture,
    tenantId,
    admin: `Bearer ${createTestAuthToken(auth, tenant)}`,
    accounting: await createSiteMemberBearer(
      base,
      auth,
      tenant,
      'ACCOUNTING',
      await resolveTestMainSiteId(base, tenant.tenantId),
    ),
    sales: await createMemberBearer(base, auth, tenant, 'SALES'),
  };
}
