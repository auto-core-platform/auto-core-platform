import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AUSTRIAN_SETUP_PROVIDER } from '../../src/cash-register/austria/austrian-setup.types.js';
import { createFakeFiskalyAt } from '../../src/cash-register/austria/fiskaly-at-fake.test-fixtures.js';
import { FiskalyAtSetupAdapter } from '../../src/cash-register/austria/fiskaly-at-setup.adapter.js';
import { enableLegacyMigrationPurgeFlag } from '../../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { runWithTenantContext } from '../tenant-test-utils.js';
import { deleteRegisterData } from './register-payment-fixtures.js';

/** The real SIGN AT adapter on the stateful fake. Call before the app is created. */
export function createAustrianProvider() {
  const original = {
    live: process.env.FISKALY_SIGN_AT_LIVE_ENABLED,
    kek: process.env.SECRET_ENCRYPTION_KEY,
  };
  process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
  process.env.SECRET_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  const fake = createFakeFiskalyAt();
  const adapter = new FiskalyAtSetupAdapter(fake.fetchImpl, fake.env);
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  return {
    fake,
    configure: (builder: TestingModuleBuilder) =>
      builder.overrideProvider(AUSTRIAN_SETUP_PROVIDER).useValue(adapter),
    restoreEnv() {
      restore('FISKALY_SIGN_AT_LIVE_ENABLED', original.live);
      restore('SECRET_ENCRYPTION_KEY', original.kek);
    },
  };
}

/** Registers a register through the API, like an owner does; returns its id. */
export async function setUpAustrianRegister(
  app: INestApplication,
  token: string,
  siteId: string,
): Promise<string> {
  const base = `/api/sites/${siteId}/cash-registers`;
  const server = () => request(app.getHttpServer());
  const auth = { Authorization: `Bearer ${token}` };
  await server()
    .put(`${base}/finanzonline`)
    .set(auth)
    .send({
      participantId: 'TEILNEHM4499',
      userId: 'kassenuser99',
      pin: 'geheim-PIN-4499',
    })
    .expect(200);
  const created = await server()
    .post(base)
    .set(auth)
    .send({ name: 'Kassa AT' })
    .expect(201);
  const { id } = created.body as { id: string };
  await server().post(`${base}/${id}/setup`).set(auth).expect(200);
  return id;
}

export async function deleteAustrianRegisterData(
  prisma: PrismaClient,
  tenantId: string,
) {
  const where = { tenant_id: tenantId };
  await runWithTenantContext(tenantId, () =>
    prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await tx.registerExport.deleteMany({ where });
      await tx.registerReceipt.deleteMany({ where });
    }),
  );
  await deleteRegisterData(prisma, tenantId);
  await runWithTenantContext(tenantId, () =>
    prisma.fiscalProviderAccount.deleteMany({ where }),
  );
}
