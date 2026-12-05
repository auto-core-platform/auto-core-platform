import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication, UnprocessableEntityException } from '@nestjs/common';
import request from 'supertest';
import { ScannerLookupService } from '../src/integrations/autoscan/scanner-lookup.service.js';
import { SCANNER_OPERATION_HANDLERS } from '../src/integrations/autoscan/soap/scanner-operation-handler.js';
import type { ScannerOperationHandler } from '../src/integrations/autoscan/soap/scanner-operation-handler.js';
import { serializeField } from '../src/integrations/autoscan/soap/soap-response.js';
import { SOAP_BODY_LIMIT_BYTES } from '../src/integrations/autoscan/soap/soap-xml.js';
import {
  createScannerCredentials,
  hashScannerCredentials,
  type ScannerCredentials,
} from '../src/integrations/autoscan/scanner-credentials.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveApiKeyPepper } from '../src/public-api/api-keys/api-key-pepper.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const URL = '/api/integrations/autoscan/soap';
const NS = 'http://autoscan.cssteam.at';

const handlers: ScannerOperationHandler[] = [
  {
    operation: 'GetStorageInfo',
    handle: async () => [serializeField('Storages', 'S-1')],
  },
  {
    operation: 'GetArticles',
    handle: async () => {
      throw new UnprocessableEntityException('internal detail 4711');
    },
  },
  {
    operation: 'GetCustomerOrder',
    handle: async () => {
      throw new Error('boom secret-stack-marker');
    },
  },
];

type Seeded = {
  integrationId: string;
  credentials: ScannerCredentials;
  installationId: string;
};

const envelope = (inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${inner}</soap:Body></soap:Envelope>`;

const field = (xml: string, name: string) =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];

describe('autoscan SOAP endpoint (e2e, AUT-1184)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(SCANNER_OPERATION_HANDLERS).useValue(handlers),
    );
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'autoscan-soap');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function seed(
    enabledModules: string[] = ['ARTICLE_STORAGE_INFO', 'CUSTOMER_ORDER'],
  ): Promise<Seeded> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const credentials = createScannerCredentials(tenant.tenantId);
    const integrationId = randomUUID();
    const digests = await hashScannerCredentials(
      integrationId,
      credentials,
      resolveApiKeyPepper()!,
    );
    await tenantPrisma.scannerIntegration.create({
      data: {
        id: integrationId,
        tenant_id: tenant.tenantId,
        name: 'SOAP test',
        basic_username: credentials.basicUsername,
        access_key_hash: digests.accessKeyHash,
        token_hash: digests.tokenHash,
        hash_version: digests.hashVersion,
        enabled_modules: enabledModules,
      },
    });
    const installationId = randomUUID();
    await tenantPrisma.scannerInstallation.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: integrationId,
        installation_id: installationId,
      },
    });
    return { integrationId, credentials, installationId };
  }

  async function linkUser(
    seeded: Seeded,
    locale: 'de' | 'en' | null,
  ): Promise<string> {
    const scannerUserId = randomUUID();
    const user = await prisma.user.create({
      data: {
        firebaseUid: `e2e-soap-${scannerUserId}`,
        email: `soap-${scannerUserId}@example.com`,
        active_tenant_id: tenant.tenantId,
        locale,
        memberships: {
          create: { tenant_id: tenant.tenantId, role: 'SALES' },
        },
      },
      select: { id: true },
    });
    await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).scannerUserLink.create({
      data: {
        tenant_id: tenant.tenantId,
        integration_id: seeded.integrationId,
        scanner_user_id: scannerUserId,
        user_id: user.id,
      },
    });
    return scannerUserId;
  }

  const basic = (c: ScannerCredentials, key = c.accessKey) =>
    `Basic ${Buffer.from(`${c.basicUsername}:${key}`).toString('base64')}`;

  const operationXml = (
    seeded: Seeded,
    operation: string,
    userId?: string,
    token = seeded.credentials.authenticationToken,
  ) =>
    envelope(
      `<${operation} xmlns="${NS}"><request>` +
        `<AuthenticationToken>${token}</AuthenticationToken>` +
        `<InstallationId>${seeded.installationId}</InstallationId>` +
        (userId ? `<UserId>${userId}</UserId>` : '') +
        `</request></${operation}>`,
    );

  const post = (seeded: Seeded, xml: string, action?: string, key?: string) => {
    const req = request(app.getHttpServer())
      .post(URL)
      .set('Authorization', basic(seeded.credentials, key))
      .set('Content-Type', 'text/xml; charset=utf-8');
    if (action) {
      req.set('SOAPAction', `"${NS}/${action}"`);
    }
    return req.send(xml);
  };

  const healthXml = envelope(`<GetHealth xmlns="${NS}" />`);

  it('1: GetHealth with valid Basic credentials only is Healthy', async () => {
    const seeded = await seed();
    const res = await post(seeded, healthXml, 'GetHealth').expect(200);

    expect(res.headers['content-type']).toContain('text/xml');
    expect(field(res.text, 'Status')).toBe('Healthy');
    expect(res.text).not.toContain('StatusCode');
  });

  it('2: GetHealth is Degraded while the integration has no module enabled', async () => {
    const seeded = await seed([]);
    const res = await post(seeded, healthXml, 'GetHealth').expect(200);

    expect(field(res.text, 'Status')).toBe('Degraded');
  });

  it('GetHealth is Unhealthy, not a fault, when the database fails during authentication', async () => {
    const seeded = await seed();
    const lookup = jest
      .spyOn(app.get(ScannerLookupService), 'findForVerification')
      .mockRejectedValueOnce(new Error('connection refused'));
    try {
      const res = await post(seeded, healthXml, 'GetHealth').expect(200);

      expect(field(res.text, 'Status')).toBe('Unhealthy');
      expect(res.text).not.toContain('connection refused');
    } finally {
      lookup.mockRestore();
    }
  });

  it('a database failure is still a fault for every other operation', async () => {
    const seeded = await seed();
    const lookup = jest
      .spyOn(app.get(ScannerLookupService), 'findForVerification')
      .mockRejectedValueOnce(new Error('connection refused'));
    try {
      const res = await post(
        seeded,
        operationXml(seeded, 'GetStorageInfo'),
        'GetStorageInfo',
      ).expect(500);
      expect(res.text).toContain('<faultcode>soap:Server</faultcode>');
    } finally {
      lookup.mockRestore();
    }
  });

  it('GetHealth reports the package version', async () => {
    const seeded = await seed();
    const res = await post(seeded, healthXml, 'GetHealth').expect(200);

    expect(field(res.text, 'SystemVersion')).toBe(
      (
        JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
          version: string;
        }
      ).version,
    );
  });

  it('GetHealth with a wrong access key is 401 without a body', async () => {
    const seeded = await seed();
    const res = await post(seeded, healthXml, 'GetHealth', 'wrong').expect(401);

    expect(res.text).toBe('');
  });

  it('GetHealth with a SOAPAction of another operation is a 400, never a business error', async () => {
    const seeded = await seed();
    const res = await post(seeded, healthXml, 'GetArticles').expect(400);

    expect(res.text).toBe('');
  });

  it('a business operation needs the AuthenticationToken (401 without detail)', async () => {
    const seeded = await seed();
    const res = await post(
      seeded,
      operationXml(seeded, 'GetStorageInfo', undefined, randomUUID()),
      'GetStorageInfo',
    ).expect(401);

    expect(res.text).toBe('');
  });

  it('3: a DTD or external entity is rejected before parsing', async () => {
    const seeded = await seed();
    const xml =
      `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
      operationXml(seeded, 'GetStorageInfo').replace(
        '<InstallationId>',
        '<UserId>&xxe;</UserId><InstallationId>',
      );
    const res = await post(seeded, xml, 'GetStorageInfo').expect(400);

    expect(res.text).not.toContain('root:');
  });

  it('4: a body over the cap is 413', async () => {
    const seeded = await seed();
    const xml = envelope(
      `<GetStorageInfo xmlns="${NS}"><request><UserId>${'a'.repeat(SOAP_BODY_LIMIT_BYTES)}</UserId></request></GetStorageInfo>`,
    );
    await post(seeded, xml, 'GetStorageInfo').expect(413);
  });

  it('5: a 422 domain error is HTTP 200 with an A2 status code and a localized DisplayMessage', async () => {
    const seeded = await seed();
    const german = await linkUser(seeded, null);
    const english = await linkUser(seeded, 'en');

    const de = await post(
      seeded,
      operationXml(seeded, 'GetArticles', german),
      'GetArticles',
    );
    const en = await post(
      seeded,
      operationXml(seeded, 'GetArticles', english),
      'GetArticles',
    );
    // GetArticles needs the module; this integration enabled ARTICLE_STORAGE_INFO, so the handler runs.
    expect(de.status).toBe(200);
    expect(field(de.text, 'StatusCode')).toBe('A20101');
    expect(field(de.text, 'Message')).toBe(
      'The request conflicts with the current state.',
    );
    expect(field(de.text, 'DisplayMessage')).toBe(
      'Die Aktion ist im aktuellen Zustand nicht möglich.',
    );
    expect(field(en.text, 'DisplayMessage')).toBe(
      'The action is not possible in the current state.',
    );
    expect(de.text).not.toContain('4711');
  });

  it('6: an unexpected error is a SOAP fault with a trace id and no stack trace', async () => {
    const seeded = await seed();
    const userId = await linkUser(seeded, null);
    const res = await post(
      seeded,
      operationXml(seeded, 'GetCustomerOrder', userId),
      'GetCustomerOrder',
    ).expect(500);

    const traceId = field(res.text, 'TraceId');
    expect(traceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.text).toContain('<faultcode>soap:Server</faultcode>');
    expect(res.text).not.toContain('secret-stack-marker');
    expect(res.text).not.toMatch(/\.ts:\d+|node_modules|at Object/);
  });

  it('7: SOAPAction and body element that disagree give a type-1 error', async () => {
    const seeded = await seed();
    const res = await post(
      seeded,
      operationXml(seeded, 'GetStorageInfo'),
      'GetArticles',
    ).expect(200);

    expect(field(res.text, 'StatusCode')).toBe('A10902');
    expect(res.text).toContain('<GetStorageInfoResponse');
  });

  it('answers a successful operation with StatusCode 0 and its own fields', async () => {
    const seeded = await seed();
    const userId = await linkUser(seeded, 'en');
    const res = await post(
      seeded,
      operationXml(seeded, 'GetStorageInfo', userId),
      'GetStorageInfo',
    ).expect(200);

    expect(field(res.text, 'StatusCode')).toBe('0');
    expect(field(res.text, 'Storages')).toBe('S-1');
  });

  it('answers an operation without a handler like a disabled module (type 3)', async () => {
    const seeded = await seed(['DEPOT_ORDER']);
    const res = await post(
      seeded,
      operationXml(seeded, 'GetDepotOrders'),
      'GetDepotOrders',
    ).expect(200);

    expect(field(res.text, 'StatusCode')).toBe('A30903');
  });

  it('answers an operation outside the contract with a type-1 error', async () => {
    const seeded = await seed();
    const res = await post(
      seeded,
      operationXml(seeded, 'PutArticleIntoStorage'),
      'PutArticleIntoStorage',
    ).expect(200);

    expect(field(res.text, 'StatusCode')).toBe('A10901');
  });

  it('serves no WSDL', async () => {
    await request(app.getHttpServer()).get(`${URL}?wsdl`).expect(404);
  });

  it('writes one request-log row per request and never the body', async () => {
    const seeded = await seed();
    await post(seeded, healthXml, 'GetHealth').expect(200);
    await post(
      seeded,
      operationXml(seeded, 'GetDepotOrders'),
      'GetDepotOrders',
    ).expect(200);

    const rows = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).scannerRequestLog.findMany({
      where: { integration_id: seeded.integrationId },
      orderBy: { created_at: 'asc' },
    });
    expect(rows.map((r) => r.operation)).toEqual([
      'GetHealth',
      'GetDepotOrders',
    ]);
    expect(JSON.stringify(rows)).not.toContain(seeded.installationId);
  });
});
