import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SCANNER_OPERATION_HANDLERS } from '../src/integrations/autoscan/soap/scanner-operation-handler.js';
import type { ScannerOperationHandler } from '../src/integrations/autoscan/soap/scanner-operation-handler.js';
import { serializeField } from '../src/integrations/autoscan/soap/soap-response.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const NS = 'http://autoscan.cssteam.at';

const handlers: ScannerOperationHandler[] = [
  {
    operation: 'GetStorageInfo',
    handle: async () => [serializeField('Storages', 'S-1')],
  },
];

type Secrets = {
  basicUsername: string;
  accessKey: string;
  authenticationToken: string;
};
type Entry = { id: string; blocked: boolean; used: boolean };
type Setup = {
  id: string;
  secrets: Secrets;
  /** autoscan InstallationIds of two devices. */
  devices: [string, string];
  installations: Entry[];
  userLink: Entry;
};

describe('Scanner blocking (e2e, AUT-3507)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let adminA: string;
  let adminB: string;

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(SCANNER_OPERATION_HANDLERS).useValue(handlers),
    );
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenantA = await createTestTenant(prisma, 'scanner-block-a');
    tenantB = await createTestTenant(prisma, 'scanner-block-b');
    adminA = `Bearer ${createTestAuthToken(auth, tenantA, { role: 'ADMIN' })}`;
    adminB = `Bearer ${createTestAuthToken(auth, tenantB, { role: 'ADMIN' })}`;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  const http = () => request(app.getHttpServer());

  const admin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    http()
      [method](`/api/scanner-integrations${path}`)
      .set('Authorization', adminA);

  async function setup(anonymousReads = false): Promise<Setup> {
    const created = await admin('post', '')
      .send({ name: 'Blocking' })
      .expect(201);
    const id: string = created.body.id;
    await admin('patch', `/${id}`)
      .send({ enabledModules: ['ARTICLE_STORAGE_INFO'], anonymousReads })
      .expect(200);
    const devices: [string, string] = [randomUUID(), randomUUID()];
    for (const installationId of devices) {
      await admin('post', `/${id}/installations`)
        .send({ installationId })
        .expect(201);
    }
    const options = await admin('get', '/options').expect(200);
    const linked = await admin('post', `/${id}/user-links`)
      .send({ scannerUserId: 'worker', userId: options.body.users[0].id })
      .expect(201);
    return {
      id,
      secrets: created.body.secrets,
      devices,
      installations: devices.map((device) =>
        linked.body.installations.find(
          (row: { installationId: string }) => row.installationId === device,
        ),
      ),
      userLink: linked.body.userLinks[0],
    };
  }

  /** The type-3 status code of one scan; `0` when it was executed. */
  async function scan(
    { secrets }: Setup,
    installationId: string,
    userId: string | null = 'worker',
  ): Promise<string | undefined> {
    const res = await http()
      .post('/api/integrations/autoscan/soap')
      .auth(secrets.basicUsername, secrets.accessKey)
      .set('Content-Type', 'text/xml; charset=utf-8')
      .set('SOAPAction', `"${NS}/GetStorageInfo"`)
      .send(
        `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><GetStorageInfo xmlns="${NS}"><request>` +
          `<AuthenticationToken>${secrets.authenticationToken}</AuthenticationToken>` +
          `<InstallationId>${installationId}</InstallationId>` +
          (userId ? `<UserId>${userId}</UserId>` : '') +
          `</request></GetStorageInfo></soap:Body></soap:Envelope>`,
      )
      .expect(200);
    return /<StatusCode>([^<]*)<\/StatusCode>/.exec(res.text)?.[1];
  }

  const current = async (id: string) => {
    const list = await admin('get', '').expect(200);
    return list.body.data.find((row: { id: string }) => row.id === id) as {
      installations: (Entry & { installationId: string })[];
      userLinks: Entry[];
    };
  };

  const logCount = async (id: string) =>
    (await admin('get', `/${id}/requests`).expect(200)).body.total as number;

  const auditRows = (entityId: string) =>
    createTenantAwarePrisma(prisma, tenantA.tenantId).auditLog.findMany({
      where: { entity_type: 'ScannerIntegration', entity_id: entityId },
      orderBy: { occurred_at: 'asc' },
    });

  it('blocks a used device: its next scan is refused, the other device keeps working, the log stays', async () => {
    const seeded = await setup();
    const [first, second] = seeded.devices;
    const [row] = seeded.installations;
    expect(row).toMatchObject({ used: false, blocked: false });

    expect(await scan(seeded, first)).toBe('0');
    const scanned = (await current(seeded.id)).installations;
    expect(scanned.find((entry) => entry.id === row.id)?.used).toBe(true);
    expect(scanned.find((entry) => entry.id !== row.id)?.used).toBe(false);

    const path = `/${seeded.id}/installations/${row.id}`;
    await admin('patch', path).send({ blocked: true }).expect(200);
    expect(await scan(seeded, first)).toBe('A30907');
    expect(await scan(seeded, second)).toBe('0');
    expect(await logCount(seeded.id)).toBe(3);

    await admin('patch', path).send({ blocked: false }).expect(200);
    expect(await scan(seeded, first)).toBe('0');
    expect(await logCount(seeded.id)).toBe(4);
  });

  it('blocks a used user link, also against an anonymous read, without blocking the device', async () => {
    const seeded = await setup(true);
    const [device] = seeded.devices;
    expect(await scan(seeded, device)).toBe('0');

    const res = await admin(
      'patch',
      `/${seeded.id}/user-links/${seeded.userLink.id}`,
    )
      .send({ blocked: true })
      .expect(200);
    expect(res.body.userLinks[0]).toMatchObject({ blocked: true, used: true });

    expect(await scan(seeded, device)).toBe('A30908');
    expect(await scan(seeded, device, null)).toBe('0');
    expect(await logCount(seeded.id)).toBe(3);
  });

  it('writes block and unblock to the audit log once each', async () => {
    const seeded = await setup();
    const path = `/${seeded.id}/installations/${seeded.installations[0].id}`;
    const before = (await auditRows(seeded.id)).length;

    await admin('patch', path).send({ blocked: true }).expect(200);
    await admin('patch', path).send({ blocked: true }).expect(200);
    await admin('patch', path).send({ blocked: false }).expect(200);
    await admin('patch', `/${seeded.id}/user-links/${seeded.userLink.id}`)
      .send({ blocked: true })
      .expect(200);

    const added = JSON.stringify((await auditRows(seeded.id)).slice(before));
    expect((await auditRows(seeded.id)).length - before).toBe(3);
    expect(added).toContain('"blocked":true');
    expect(added).toContain('"blocked":false');
    expect(added).toContain('"scannerUserId":"worker"');
  });

  it('removes a never-used entry and refuses to remove a used one', async () => {
    const seeded = await setup();
    const [used, unused] = seeded.installations;
    await scan(seeded, seeded.devices[0]);

    for (const path of [
      `/${seeded.id}/installations/${used.id}`,
      `/${seeded.id}/user-links/${seeded.userLink.id}`,
    ]) {
      const refused = await admin('delete', path).expect(422);
      expect(refused.body.code).toBe('SCANNER_ENTRY_IN_USE');
    }
    await admin('delete', `/${seeded.id}/installations/${unused.id}`).expect(
      200,
    );
    await admin('delete', `/${seeded.id}/installations/${unused.id}`).expect(
      404,
    );
    expect(await logCount(seeded.id)).toBe(1);
  });

  it('never lets another tenant block an entry', async () => {
    const seeded = await setup();
    for (const path of [
      `installations/${seeded.installations[0].id}`,
      `user-links/${seeded.userLink.id}`,
    ]) {
      await http()
        .patch(`/api/scanner-integrations/${seeded.id}/${path}`)
        .set('Authorization', adminB)
        .send({ blocked: true })
        .expect(404);
    }
    expect(await scan(seeded, seeded.devices[0])).toBe('0');
  });
});
