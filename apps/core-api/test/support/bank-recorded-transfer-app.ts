import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../../src/common/index.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from '../tenant-test-utils.js';
import { bankFixture } from './bank-reconciliation-fixture.js';

/** App, tenant, bank fixture with reconciliation enabled, and admin and SALES bearers. */
export async function startBankApp(label: string) {
  const app: INestApplication = (
    await Test.createTestingModule({ imports: [AppModule] }).compile()
  )
    .createNestApplication()
    .setGlobalPrefix('api')
    .useGlobalPipes(createGlobalValidationPipe());
  await app.init();
  const base = app.get(PrismaService);
  const tenant = await createTestTenant(base, label);
  const prisma = createTenantAwarePrisma(base, tenant.tenantId);
  const fixture = await bankFixture(prisma, tenant.tenantId);
  const auth = app.get(AuthService);
  await fixture.enable(true);
  return {
    app,
    base,
    prisma,
    fixture,
    tenant,
    admin: `Bearer ${createTestAuthToken(auth, tenant)}`,
    sales: await createMemberBearer(base, auth, tenant, 'SALES'),
  };
}
