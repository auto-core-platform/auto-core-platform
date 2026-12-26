/**
 * AUT-4264: the selective restore against a real PostgreSQL, with two synthetic shops. Export shop A,
 * damage it, let shop B write, restore A: A must be back and B must keep what it wrote. Needs `psql`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { seedShop, type Shop } from './helpers/restore-shop.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const TOOLS = fileURLToPath(
  new URL('../../../tools/tenant-restore', import.meta.url),
);
const databaseUrl = process.env.DATABASE_URL ?? '';

type Fingerprint = {
  totals: Record<string, string>;
  tables: Record<string, string>;
};

describe('AUT-4264 one-shop restore (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workDir: string;
  let a: Shop;
  let b: Shop;

  function tool(script: string, args: string[], tenantId: string): string {
    return execFileSync('bash', [path.join(TOOLS, script), ...args], {
      encoding: 'utf8',
      env: { ...process.env, CONFIRM_TENANT_ID: tenantId, DRY_RUN: '0' },
    });
  }

  function fingerprint(shop: Shop): Fingerprint {
    const script = path.join(TOOLS, 'fingerprint.mjs');
    return JSON.parse(
      execFileSync('node', [script, databaseUrl, shop.tenantId], {
        encoding: 'utf8',
      }),
    ) as Fingerprint;
  }

  function differences(before: Fingerprint, after: Fingerprint): string {
    const files = [before, after].map((value, index) => {
      const file = path.join(workDir, `fingerprint-${index}.json`);
      writeFileSync(file, JSON.stringify(value));
      return file;
    });
    const script = path.join(TOOLS, 'fingerprint.mjs');
    try {
      return execFileSync('node', [script, '--compare', ...files], {
        encoding: 'utf8',
      }).trim();
    } catch (error) {
      return String((error as { stdout?: string }).stdout).trim();
    }
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    workDir = mkdtempSync(path.join(tmpdir(), 'aut4264-'));
    a = await seedShop(prisma, 'aut4264a');
    b = await seedShop(prisma, 'aut4264b');
  });

  afterAll(async () => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
    if (!app) return;
    try {
      for (const shop of [a, b]) {
        if (!shop) continue;
        await shop.db.signatureRequest.deleteMany({});
        await cleanupTestTenantGraph(prisma, shop.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('brings shop A back and keeps the newer writes of shop B', async () => {
    const aAtRestorePoint = fingerprint(a);
    const dump = path.join(workDir, 'shop-a.sql');
    tool('export-tenant-data.sh', [databaseUrl, a.tenantId, dump], a.tenantId);

    await a.db.inventoryStock.update({
      where: { id: a.stockId },
      data: { quantity_on_hand: 0 },
    });
    await a.db.payment.deleteMany({});
    await a.db.signatureRequest.updateMany({
      data: { signed_pdf_sha256: null },
    });
    await b.db.inventoryStock.update({
      where: { id: b.stockId },
      data: { quantity_on_hand: 99 },
    });
    await b.db.customer.create({
      data: {
        tenant_id: b.tenantId,
        type: 'PRIVATE',
        first_name: 'Newer',
        last_name: 'Write',
      },
    });
    const bAfterNewWrites = fingerprint(b);
    expect(differences(aAtRestorePoint, fingerprint(a))).toContain(
      'totals.signed_documents',
    );

    tool('restore-tenant-data.sh', [databaseUrl, a.tenantId, dump], a.tenantId);

    expect(differences(aAtRestorePoint, fingerprint(a))).toBe('identical');
    expect(differences(bAfterNewWrites, fingerprint(b))).toBe('identical');
    expect(fingerprint(a).totals.stock_on_hand).toBe('7.000');
  }, 180_000);
});
