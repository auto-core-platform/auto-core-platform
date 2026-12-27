import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { AuthService } from '../../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { createE2eApp } from '../helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from '../tenant-test-utils.js';
import { teardownTestApp } from '../test-lifecycle.js';

/** Setup of `purchase-order-search.benchmark.e2e-spec.ts`: 5,000 orders and the built API to ask. */
export const ORDERS = 5_000;
const LINES_PER_ORDER = 3;
const CHUNK = 500;
const PARTS = 500;
export const MAX_ANSWER_MS = 500;
const PORT = 3196;
const API = `http://127.0.0.1:${PORT}/api`;

const chunks = <T>(rows: T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) =>
    rows.slice(i * CHUNK, (i + 1) * CHUNK),
  );

export async function startPurchaseOrderSearchBenchmark() {
  const app = await createE2eApp();
  const basePrisma = app.get(PrismaService);
  const tenant = await createTestTenant(basePrisma, 'po-search-bench');
  const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
  const headers: Record<string, string> = {};
  let server: ChildProcess;

  async function seed() {
    const tenantId = tenant.tenantId;
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Mahle Parts',
        email: `bench-${tenantId}@example.test`,
      },
    });
    await prisma.catalogItem.createMany({
      data: Array.from({ length: PARTS }, (_, i) => ({
        tenant_id: tenantId,
        sku: `BENCH-${i}`,
        name: `Oil Filter ${i}`,
        cost_price: 10,
        retail_price: 20,
      })),
    });
    const parts = await prisma.catalogItem.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const numbers = Array.from({ length: ORDERS }, (_, i) => i);
    for (const batch of chunks(numbers)) {
      await prisma.purchaseOrder.createMany({
        data: batch.map((i) => ({
          tenant_id: tenantId,
          site_id: siteId,
          vendor_id: vendor.id,
          order_number: `PO-BENCH-${String(i).padStart(5, '0')}`,
        })),
      });
    }
    const orders = await prisma.purchaseOrder.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const lines = orders.flatMap(({ id }, order) =>
      Array.from({ length: LINES_PER_ORDER }, (_, line_no) => ({
        tenant_id: tenantId,
        purchase_order_id: id,
        catalog_item_id: parts[(order + line_no) % PARTS].id,
        line_no,
        quantity: 1,
      })),
    );
    for (const batch of chunks(lines)) {
      await prisma.purchaseOrderItem.createMany({ data: batch });
    }
    for (const batch of chunks(orders)) {
      await prisma.purchaseReceipt.createMany({
        data: batch.map(({ id }) => ({
          tenant_id: tenantId,
          purchase_order_id: id,
          delivery_note_number: `LS-${id}`,
          received_on: new Date(),
        })),
      });
    }
    await prisma.purchaseReceipt.create({
      data: {
        tenant_id: tenantId,
        purchase_order_id: orders[0].id,
        delivery_note_number: 'DN-4711',
        received_on: new Date(),
      },
    });
  }

  async function startServer() {
    execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
    server = spawn(process.execPath, ['dist/main.js'], {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(PORT),
        NOTIFICATION_EMAIL_MODE: 'fake',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && server.exitCode === null) {
      const health = await fetch(`${API}/health`).catch(() => null);
      if (health?.ok) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('The built API did not start');
  }

  async function stop() {
    server?.kill();
    // In chunks: one delete of everything outlives the audit transaction.
    const where = { tenant_id: tenant.tenantId };
    for (const model of [
      prisma.purchaseReceipt,
      prisma.purchaseOrderItem,
      prisma.purchaseOrder,
    ] as unknown as Array<PrismaService['purchaseOrder']>) {
      const rows = await model.findMany({ where, select: { id: true } });
      for (const batch of chunks(rows)) {
        await model.deleteMany({
          where: { ...where, id: { in: batch.map((row) => row.id) } },
        });
      }
    }
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  }

  async function timed(path: string) {
    const started = performance.now();
    const response = await fetch(`${API}${path}`, { headers });
    const body = (await response.json()) as unknown;
    const ms = Math.round(performance.now() - started);
    if (response.status !== 200) {
      throw new Error(`${path} answered ${response.status}`);
    }
    return { ms, body: JSON.stringify(body) };
  }

  await seed();
  await startServer();
  const token = createTestAuthToken(app.get(AuthService), tenant);
  headers.Authorization = `Bearer ${token}`;
  const handshake = await fetch(`${API}/auth/scope-context`, {
    method: 'POST',
    headers: { Authorization: headers.Authorization },
  });
  const { scopeContext } = (await handshake.json()) as {
    scopeContext: string;
  };
  headers[SCOPE_CONTEXT_HEADER] = scopeContext;

  return { timed, stop };
}
