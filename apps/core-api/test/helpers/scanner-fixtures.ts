import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import { XMLParser } from 'fast-xml-parser';
import request from 'supertest';
import {
  createScannerCredentials,
  hashScannerCredentials,
  type ScannerCredentials,
} from '../../src/integrations/autoscan/scanner-credentials.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { resolveApiKeyPepper } from '../../src/public-api/api-keys/api-key-pepper.js';
import {
  createTenantAwarePrisma,
  type TestTenantResult,
  withoutTenantContext,
} from '../tenant-test-utils.js';

const SOAP_URL = '/api/integrations/autoscan/soap';
const NS = 'http://autoscan.cssteam.at';
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false });

export type SeededScanner = {
  integrationId: string;
  credentials: ScannerCredentials;
  /** autoscan `InstallationId` as sent in the body. */
  installationId: string;
  /** Primary key of the installation row, for storage mappings. */
  installationRowId: string;
};

/** An integration with hashed credentials and one installation. */
export async function seedScannerIntegration(
  prisma: PrismaService,
  tenant: TestTenantResult,
  options: { modules: string[]; name?: string },
): Promise<SeededScanner> {
  const tp = createTenantAwarePrisma(prisma, tenant.tenantId);
  const credentials = createScannerCredentials(tenant.tenantId);
  const integrationId = randomUUID();
  const digests = await hashScannerCredentials(
    integrationId,
    credentials,
    resolveApiKeyPepper()!,
  );
  await tp.scannerIntegration.create({
    data: {
      id: integrationId,
      tenant_id: tenant.tenantId,
      name: options.name ?? 'Scanner e2e',
      basic_username: credentials.basicUsername,
      access_key_hash: digests.accessKeyHash,
      token_hash: digests.tokenHash,
      hash_version: digests.hashVersion,
      enabled_modules: options.modules,
    },
  });
  const installationId = randomUUID();
  const installation = await tp.scannerInstallation.create({
    data: {
      tenant_id: tenant.tenantId,
      integration_id: integrationId,
      installation_id: installationId,
    },
  });
  return {
    integrationId,
    credentials,
    installationId,
    installationRowId: installation.id,
  };
}

/** Maps an autoscan `StorageLocation` code to a site and an optional warehouse root. */
export async function mapScannerStorage(
  prisma: PrismaService,
  tenant: TestTenantResult,
  scanner: SeededScanner,
  mapping: {
    storageCode: string;
    siteId: string;
    warehouseLocationId?: string;
    /** Opt-in receiving bin (put-away). */
    receivingBinId?: string;
  },
): Promise<void> {
  await createTenantAwarePrisma(
    prisma,
    tenant.tenantId,
  ).scannerStorageMapping.create({
    data: {
      tenant_id: tenant.tenantId,
      scanner_installation_id: scanner.installationRowId,
      storage_code: mapping.storageCode,
      site_id: mapping.siteId,
      warehouse_location_id: mapping.warehouseLocationId ?? null,
      receiving_bin_id: mapping.receivingBinId ?? null,
    },
  });
}

/** A user with tenant and site membership, linked to the integration. Returns the scanner `UserId`. */
export async function linkScannerUser(
  prisma: PrismaService,
  tenant: TestTenantResult,
  scanner: SeededScanner,
  options: { role: TenantMemberRole; siteId: string },
): Promise<string> {
  const tp = createTenantAwarePrisma(prisma, tenant.tenantId);
  const scannerUserId = randomUUID();
  const user = await withoutTenantContext(prisma).user.create({
    data: {
      firebaseUid: `e2e-scanner-${scannerUserId}`,
      email: `scanner-${scannerUserId}@example.com`,
      active_tenant_id: tenant.tenantId,
      memberships: {
        create: { tenant_id: tenant.tenantId, role: options.role },
      },
    },
    select: { id: true },
  });
  await tp.siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: user.id,
      site_id: options.siteId,
    },
  });
  await tp.scannerUserLink.create({
    data: {
      tenant_id: tenant.tenantId,
      integration_id: scanner.integrationId,
      scanner_user_id: scannerUserId,
      user_id: user.id,
    },
  });
  return scannerUserId;
}

/** Posts one SOAP operation with Basic auth and returns its parsed `<Op>Result`. */
export async function callSoapOperation(
  app: INestApplication,
  scanner: SeededScanner,
  operation: string,
  fields: Record<string, string>,
): Promise<Record<string, any>> {
  const body =
    `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
    `<${operation} xmlns="${NS}"><request>` +
    `<AuthenticationToken>${scanner.credentials.authenticationToken}</AuthenticationToken>` +
    `<InstallationId>${scanner.installationId}</InstallationId>` +
    Object.entries(fields)
      .map(([k, v]) => `<${k}>${v}</${k}>`)
      .join('') +
    `</request></${operation}></soap:Body></soap:Envelope>`;
  const basic = Buffer.from(
    `${scanner.credentials.basicUsername}:${scanner.credentials.accessKey}`,
  ).toString('base64');
  const res = await request(app.getHttpServer())
    .post(SOAP_URL)
    .set('Authorization', `Basic ${basic}`)
    .set('Content-Type', 'text/xml; charset=utf-8')
    .set('SOAPAction', `"${NS}/${operation}"`)
    .send(body)
    .expect(200);
  const parsed = parser.parse(res.text) as {
    Envelope: { Body: Record<string, Record<string, any>> };
  };
  return parsed.Envelope.Body[`${operation}Response`][
    `${operation}Result`
  ] as Record<string, any>;
}
