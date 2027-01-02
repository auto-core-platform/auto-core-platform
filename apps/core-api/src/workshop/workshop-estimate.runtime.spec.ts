import {
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { WorkshopEstimateService } from './workshop-estimate.service.js';
import { CodeWithdrawalTextSource } from './distance-contract/withdrawal-text.source.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';

function buildService(role: string | undefined) {
  const tx = {
    workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopEstimateVersion: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    workshopOrder: tx.workshopOrder,
    workshopEstimateVersion: tx.workshopEstimateVersion,
    workshopEstimate: tx.workshopEstimate,
    workshopEstimateSequence: { upsert: jest.fn() },
    financeSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'tm-1' }) },
    siteMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: jest
      .fn()
      .mockReturnValue(role ? { role, userId: 'u-1' } : undefined),
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
  };
  const siteContext = {
    getSiteId: jest.fn().mockResolvedValue('site-1'),
  };
  const pdf = {
    requestGeneration: jest.fn(),
    getPdf: jest.fn(),
    renderDraftPreview: jest.fn(),
  };
  const outbox = asFake<NotificationOutboxService>({
    enqueueInTx: jest.fn(),
  });
  const wakeUps = { enqueueWakeUp: jest.fn() };
  const overruns = { observe: jest.fn().mockResolvedValue(null) };
  const service = new WorkshopEstimateService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    pdf as never,
    outbox,
    wakeUps as never,
    overruns as never,
    { emitVersion: jest.fn().mockResolvedValue(undefined) } as never,
    new CodeWithdrawalTextSource(),
  );
  return { service, prisma, tenantContext, pdf };
}

describe('WorkshopEstimateService access and send gating', () => {
  const previousFlag = process.env[SEND_FLAG];

  afterEach(() => {
    if (previousFlag === undefined) {
      delete process.env[SEND_FLAG];
    } else {
      process.env[SEND_FLAG] = previousFlag;
    }
  });

  it.each([
    [
      'create',
      (service: WorkshopEstimateService) => service.createForOrder('order-1'),
    ],
    [
      'list',
      (service: WorkshopEstimateService) => service.listForOrder('order-1'),
    ],
    [
      'revise',
      (service: WorkshopEstimateService) => service.createRevision('order-1'),
    ],
    [
      'read',
      (service: WorkshopEstimateService) => service.getVersion('version-1'),
    ],
    [
      'send',
      (service: WorkshopEstimateService) => service.sendVersion('version-1'),
    ],
    [
      'request pdf',
      (service: WorkshopEstimateService) =>
        service.requestVersionPdf('version-1'),
    ],
    [
      'download pdf',
      (service: WorkshopEstimateService) => service.getVersionPdf('version-1'),
    ],
    [
      'draft preview',
      (service: WorkshopEstimateService) =>
        service.getDraftPreview('version-1'),
    ],
    [
      'communications',
      (service: WorkshopEstimateService) =>
        service.listCommunicationsForOrder('order-1'),
    ],
  ])(
    'refuses a TECH session on %s without touching the database',
    async (_name, call) => {
      process.env[SEND_FLAG] = 'true';
      const { service, prisma, pdf } = buildService('TECH');

      await expect(call(service)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.workshopEstimate.findFirst).not.toHaveBeenCalled();
      expect(pdf.requestGeneration).not.toHaveBeenCalled();
      expect(pdf.getPdf).not.toHaveBeenCalled();
      expect(pdf.renderDraftPreview).not.toHaveBeenCalled();
    },
  );

  it('keeps sending closed while the legal copy is unapproved (503, no transaction)', async () => {
    delete process.env[SEND_FLAG];
    const { service, prisma } = buildService('ADMIN');
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue({
      id: 'version-1',
    });

    const error = await service
      .sendVersion('version-1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'ESTIMATE_SEND_DISABLED',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses an emailed send when the approval link base is not configured (503, no transaction)', async () => {
    process.env[SEND_FLAG] = 'true';
    const previousBase = process.env.ESTIMATE_APPROVAL_BASE_URL;
    delete process.env.ESTIMATE_APPROVAL_BASE_URL;
    const { service, prisma } = buildService('ADMIN');
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue({
      id: 'version-1',
    });

    try {
      const error = await service
        .sendVersion('version-1', { notifyCustomerByEmail: true })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (error as ServiceUnavailableException).getResponse(),
      ).toMatchObject({ code: 'ESTIMATE_APPROVAL_LINK_UNAVAILABLE' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    } finally {
      if (previousBase === undefined) {
        delete process.env.ESTIMATE_APPROVAL_BASE_URL;
      } else {
        process.env.ESTIMATE_APPROVAL_BASE_URL = previousBase;
      }
    }
  });

  it('reports a missing version as not found once sending is enabled', async () => {
    process.env[SEND_FLAG] = 'true';
    const { service, prisma } = buildService('ADMIN');

    await expect(service.sendVersion('version-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('WHEN send targets an unknown id while sending is off THEN 404 ESTIMATE_VERSION_NOT_FOUND, never 503 (AUT-2538)', async () => {
    delete process.env[SEND_FLAG];
    const { service, prisma } = buildService('ADMIN');

    const error = await service
      .sendVersion('00000000-0000-4000-8000-000000000000')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error).not.toBeInstanceOf(ServiceUnavailableException);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: 'ESTIMATE_VERSION_NOT_FOUND',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('consumes no KV number when the order is not in the active site scope', async () => {
    const { service, prisma } = buildService('OWNER');
    prisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.createForOrder('order-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.workshopEstimateSequence.upsert).not.toHaveBeenCalled();
  });

  it('rejects estimate creation when customer has block_level = ALL without override', async () => {
    const { service, prisma } = buildService('ADMIN');
    prisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      site_id: 'site-1',
      status: 'INTAKE',
      order_number: 'WO-1',
      odometer: 1000,
      customer: {
        id: 'cust-1',
        block_level: 'ALL',
        block_reason: 'Zahlungsverzug',
      },
      vehicle: null,
      tasks: [],
    });

    await expect(service.createForOrder('order-1')).rejects.toMatchObject({
      status: 400,
      response: { code: 'CUSTOMER_BLOCKED_ORDERS' },
    });
    expect(prisma.workshopEstimateSequence.upsert).not.toHaveBeenCalled();
  });
});
