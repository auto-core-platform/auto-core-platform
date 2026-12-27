import { AuthService } from '../../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { createE2eApp } from '../helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from '../tenant-test-utils.js';
import { teardownTestApp } from '../test-lifecycle.js';
import { startBuiltApi } from './built-api.js';

/** Setup of `vehicle-search.benchmark.e2e-spec.ts`: 20,000 vehicles with owners and the built API to ask. */
export const VEHICLES = 20_000;
const OWNERS = 5_000;
const CHUNK = 1_000;
const PORT = 3197;
const API = `http://127.0.0.1:${PORT}/api`;
const CARS = [
  ['Volkswagen', 'Golf'],
  ['Škoda', 'Octavia'],
  ['Citroën', 'C3'],
  ['Audi', 'A4'],
  ['Mercedes-Benz', 'C 200'],
] as const;

export async function startVehicleSearchBenchmark() {
  const app = await createE2eApp();
  const basePrisma = app.get(PrismaService);
  const tenant = await createTestTenant(basePrisma, 'vehicle-search-bench');
  const tenantId = tenant.tenantId;
  const prisma = createTenantAwarePrisma(basePrisma, tenantId);

  async function seed() {
    await prisma.customer.createMany({
      data: Array.from({ length: OWNERS }, (_, i) => ({
        tenant_id: tenantId,
        first_name: 'Anna',
        last_name: i % 50 === 0 ? 'Huber' : `Kunde${i}`,
        phone_digits: `0660${String(i).padStart(7, '0')}`,
      })),
    });
    const owners = await prisma.customer.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    for (let start = 0; start < VEHICLES; start += CHUNK) {
      await prisma.vehicle.createMany({
        data: Array.from({ length: CHUNK }, (_, offset) => {
          const i = start + offset;
          const [make, model] = CARS[i % CARS.length];
          return {
            tenant_id: tenantId,
            customer_id: owners[i % owners.length].id,
            make,
            model,
            year: 2010 + (i % 15),
            plate: `GÜ-${i}AB`,
            plate_normalized: `GÜ${i}AB`,
            vin: `WVWZZZ1KZ${String(i).padStart(8, '0')}`,
          };
        }),
      });
    }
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
    // Raw and first: one audited delete of 20,000 rows outlives its transaction.
    await basePrisma.$executeRaw`DELETE FROM vehicles WHERE tenant_id = ${tenantId}`;
    await basePrisma.$executeRaw`DELETE FROM customers WHERE tenant_id = ${tenantId}`;
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  }

  return { timed, stop };
}
