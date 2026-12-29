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
import { startBuiltApi } from './built-api.js';

/** Setup of `workshop-order-search.benchmark.e2e-spec.ts`: 6,000 orders with tasks and the built API to ask. */
export const ORDERS = 6_000;
const OWNERS = 2_000;
const CHUNK = 1_000;
const PORT = 3198;
const API = `http://127.0.0.1:${PORT}/api`;
const CARS = [
  ['Volkswagen', 'Golf'],
  ['Škoda', 'Octavia'],
  ['Opel', 'Astra'],
  ['Audi', 'A4'],
] as const;
const ISSUES = ['Service', 'Bremsen prüfen', 'Klimaanlage', 'Pickerl'];

export async function startWorkshopOrderSearchBenchmark() {
  const app = await createE2eApp();
  const basePrisma = app.get(PrismaService);
  const tenant = await createTestTenant(basePrisma, 'order-search-bench');
  const tenantId = tenant.tenantId;
  const prisma = createTenantAwarePrisma(basePrisma, tenantId);
  const siteId = await resolveTestMainSiteId(basePrisma, tenantId);

  async function seed() {
    await prisma.customer.createMany({
      data: Array.from({ length: OWNERS }, (_, i) => ({
        tenant_id: tenantId,
        first_name: 'Anna',
        last_name: i % 50 === 0 ? 'Wagner' : `Kunde${i}`,
      })),
    });
    const owners = await prisma.customer.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    await prisma.vehicle.createMany({
      data: Array.from({ length: OWNERS }, (_, i) => {
        const [make, model] = CARS[i % CARS.length];
        return {
          tenant_id: tenantId,
          customer_id: owners[i].id,
          make,
          model,
          year: 2010 + (i % 15),
          plate: `W-${i}AB`,
          plate_normalized: `W${i}AB`,
          vin: `WVWZZZ1KZ${String(i).padStart(8, '0')}`,
        };
      }),
    });
    const vehicles = await prisma.vehicle.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, customer_id: true },
    });
    for (let start = 0; start < ORDERS; start += CHUNK) {
      await prisma.workshopOrder.createMany({
        data: Array.from({ length: CHUNK }, (_, offset) => {
          const i = start + offset;
          const vehicle = vehicles[i % vehicles.length];
          return {
            tenant_id: tenantId,
            site_id: siteId,
            order_number: `WO-2026-${String(i + 1).padStart(4, '0')}`,
            customer_id: vehicle.customer_id,
            vehicle_id: vehicle.id,
            reported_issue: ISSUES[i % ISSUES.length],
          };
        }),
      });
      const orders = await prisma.workshopOrder.findMany({
        where: { tenant_id: tenantId },
        select: { id: true },
        orderBy: { order_number: 'asc' },
        skip: start,
        take: CHUNK,
      });
      await prisma.workshopTask.createMany({
        data: orders.map((order) => ({
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Ölwechsel',
        })),
      });
    }
    await basePrisma.$executeRawUnsafe('ANALYZE');
  }

  await seed();
  const server = await startBuiltApi(PORT);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`,
  };
  const handshake = await fetch(`${API}/auth/scope-context`, {
    method: 'POST',
    headers,
  });
  const { scopeContext } = (await handshake.json()) as { scopeContext: string };
  headers[SCOPE_CONTEXT_HEADER] = scopeContext;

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

  async function stop() {
    server.kill();
    // Raw and first: one audited delete of thousands of rows outlives its transaction.
    await basePrisma.$executeRaw`DELETE FROM workshop_tasks WHERE tenant_id = ${tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM workshop_orders WHERE tenant_id = ${tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM vehicles WHERE tenant_id = ${tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM customers WHERE tenant_id = ${tenantId}`;
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  }

  return { timed, stop };
}
