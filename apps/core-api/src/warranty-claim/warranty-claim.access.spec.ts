import type { WarrantyClaimFieldsService } from './warranty-claim-fields.service.js';
import type { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';
import { jest } from '@jest/globals';
import { ForbiddenException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';

// Access is checked before any of these is used. Their real modules (browser, fonts, storage, branding) are
// heavy to load for every run, so empty stand-ins replace them before the services are imported.
jest.unstable_mockModule('./warranty-claim-pdf.renderer.js', () => ({
  WarrantyClaimPdfRenderer: class {},
}));
jest.unstable_mockModule(
  '../document-branding/document-branding-asset-storage.js',
  () => ({
    DocumentBrandingAssetStorage: class {},
  }),
);
jest.unstable_mockModule('../invoices/invoice-snapshot-v2.helpers.js', () => ({
  resolveBrandingSnapshot: jest.fn(),
}));
jest.unstable_mockModule('../invoices/invoice-pdf-branding.helpers.js', () => ({
  brandRenderInputUnavailable: jest.fn(),
}));

const { WarrantyClaimPdfService } =
  await import('./warranty-claim-pdf.service.js');
const { WarrantyClaimService } = await import('./warranty-claim.service.js');
const { WarrantyClaimStore } = await import('./warranty-claim.store.js');
const { WarrantyClaimDecisionService } =
  await import('./warranty-claim-decision.service.js');
const { WarrantyClaimDocumentService } =
  await import('./warranty-claim-document.service.js');

/**
 * A dependency that fails the test as soon as anything touches it. The access check must run before
 * any of them is used, so every call below has to reject without reaching the database or the site.
 */
function untouched<T>(): T {
  return new Proxy(
    {},
    {
      get: (_target, property) => {
        throw new Error(
          `dependency used before the access check: ${String(property)}`,
        );
      },
    },
  ) as unknown as T;
}

const technician = {
  getAuthenticatedUser: () => ({ role: 'TECH' }),
} as unknown as TenantContextService;

describe('warranty claim access for technicians', () => {
  const store = new WarrantyClaimStore(
    untouched<PrismaService>(),
    technician,
    untouched<SiteContextService>(),
    untouched<AuditService>(),
  );
  const service = new WarrantyClaimService(
    untouched<PrismaService>(),
    store,
    untouched<WarrantyClaimFieldsService>(),
    untouched<VehicleDocumentStorage>(),
  );
  const documents = new WarrantyClaimDocumentService(
    untouched<PrismaService>(),
    technician,
    untouched<SiteContextService>(),
    untouched<AuditService>(),
    untouched<VehicleDocumentStorage>(),
  );
  const decisions = new WarrantyClaimDecisionService(
    untouched<PrismaService>(),
    store,
    untouched<VehicleDocumentStorage>(),
  );
  const pdf = new WarrantyClaimPdfService(
    untouched<PrismaService>(),
    technician,
    untouched<SiteContextService>(),
    untouched(),
    untouched(),
    untouched(),
    untouched(),
  );

  it.each([
    ['list', () => service.list('order-1', {})],
    ['get', () => service.get('order-1', 'claim-1')],
    ['create', () => service.create('order-1', { type: 'GARANTIE' })],
    ['update', () => service.update('order-1', 'claim-1', {})],
    ['delete', () => service.delete('order-1', 'claim-1')],
    ['file again', () => decisions.refile('order-1', 'claim-1', 'KULANZ')],
    [
      'take a decision back',
      () => decisions.revertDecision('order-1', 'claim-1'),
    ],
    ['document list', () => documents.list('order-1', 'claim-1')],
    [
      'document upload',
      () => documents.upload('order-1', 'claim-1', undefined),
    ],
    [
      'photo attach',
      () => documents.attachPhoto('order-1', 'claim-1', 'media-1'),
    ],
    [
      'document removal',
      () => documents.remove('order-1', 'claim-1', 'document-1'),
    ],
    [
      'document download',
      () => documents.content('order-1', 'claim-1', 'document-1'),
    ],
    ['document archive', () => documents.archive('order-1', 'claim-1')],
    ['download the PDF', () => pdf.getPdf('order-1', 'claim-1')],
    [
      'enqueue PDF generation',
      () =>
        pdf.requestGeneration('order-1', 'claim-1', {
          targetBaseUrl: 'http://127.0.0.1:3000/api',
        }),
    ],
  ])('refuses to %s before it reaches any data', async (_name, call) => {
    await expect(call()).rejects.toThrow(ForbiddenException);
  });
});
