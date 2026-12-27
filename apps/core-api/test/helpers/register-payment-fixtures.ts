import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { enableLegacyMigrationPurgeFlag } from '../../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { runWithTenantContext } from '../tenant-test-utils.js';
import { randomUUID } from 'node:crypto';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { createFakeSignDe } from '../../src/cash-register/germany/fiskaly-sign-de-fake.test-fixtures.js';
import { FiskalySignDeAdapter } from '../../src/cash-register/germany/fiskaly-sign-de.adapter.js';
import { GERMAN_TSE_PROVIDER } from '../../src/cash-register/germany/german-tse.types.js';
import { GERMAN_DSFINVK_PROVIDER } from '../../src/cash-register/germany/export/dsfinvk.types.js';
import { createFakeDsfinvk } from '../../src/cash-register/germany/export/fiskaly-dsfinvk-fake.test-fixtures.js';
import { FiskalyDsfinvkAdapter } from '../../src/cash-register/germany/export/fiskaly-dsfinvk.adapter.js';

/** The real SIGN DE adapter on recorded answers, with a switch that takes the TSE off the network. */
export function createRegisterTse() {
  const fake = createFakeSignDe();
  const network = { down: false };
  const fetchImpl = ((input: string, init: RequestInit) =>
    network.down
      ? Promise.reject(new DOMException('down', 'TimeoutError'))
      : fake.fetchImpl(input, init)) as typeof fetch;
  const adapter = new FiskalySignDeAdapter(
    () => Promise.resolve({ apiKey: 'fake-api-key', apiSecret: 'fake-secret' }),
    fetchImpl,
    {
      FISKALY_SIGN_DE_ENABLED: 'true',
      FISKALY_SIGN_DE_LIVE_ENABLED: 'true',
    },
  );
  const dsfinvk = createFakeDsfinvk();
  const dsfinvkAdapter = new FiskalyDsfinvkAdapter(
    () => Promise.resolve({ apiKey: 'fake-api-key', apiSecret: 'fake-secret' }),
    dsfinvk.fetchImpl,
    { FISKALY_SIGN_DE_ENABLED: 'true' },
  );
  return {
    fake,
    network,
    dsfinvk,
    configure: (builder: TestingModuleBuilder) =>
      builder
        .overrideProvider(GERMAN_TSE_PROVIDER)
        .useValue(adapter)
        .overrideProvider(GERMAN_DSFINVK_PROVIDER)
        .useValue(dsfinvkAdapter),
    /** Requests that signed a payment: the end of a transaction. */
    signatures: () =>
      fake
        .requests()
        .filter((line) => line.startsWith('PUT') && line.endsWith('=2')),
  };
}

/** A German register that is already set up. */
export function tseRegisterData(
  tenantId: string,
  site: { id: string; legal_entity_id: string },
  name = 'Werkstatt',
) {
  return {
    tenant_id: tenantId,
    site_id: site.id,
    legal_entity_id: site.legal_entity_id,
    country: 'DE' as const,
    name,
    serial_number: `ACP-${randomUUID().replaceAll('-', '')}`,
    provider_unit_id: randomUUID(),
    provider_register_id: randomUUID(),
    secret_ref: 'e2e',
    env: 'TEST' as const,
    state: 'ACTIVE' as const,
  };
}

/** Frozen movements go only with the purge flag, corrections before their originals. */
export function deleteRegisterData(prisma: PrismaClient, tenantId: string) {
  const where = { tenant_id: tenantId };
  return runWithTenantContext(tenantId, () =>
    prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await tx.germanRegisterArchive.deleteMany({ where });
      await tx.cashReceiptEvent.deleteMany({ where });
      await tx.cashSafeEntry.deleteMany({ where });
      await tx.payment.deleteMany({ where });
      await tx.cashMovementLine.deleteMany({ where });
      await tx.cashMovementTender.deleteMany({ where });
      await tx.cashMovement.deleteMany({
        where: { ...where, corrects_movement_id: { not: null } },
      });
      await tx.cashMovement.deleteMany({ where });
      await tx.cashClosing.deleteMany({ where });
      await tx.registerOutage.deleteMany({ where });
      await tx.cashRegister.deleteMany({ where });
    }),
  );
}

export async function settlementOutstanding(
  app: INestApplication,
  token: string,
  invoiceId: string,
): Promise<string> {
  const res = await request(app.getHttpServer())
    .get(`/api/invoices/${invoiceId}/settlement`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return (res.body as { outstanding: string }).outstanding;
}
