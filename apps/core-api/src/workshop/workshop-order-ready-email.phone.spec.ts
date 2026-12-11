import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';
const ORDER = 'order-1';

function build(options: {
  role?: string;
  order?: { status: string; purpose: string } | null;
}) {
  const findOrder = jest
    .fn()
    .mockResolvedValue(
      options.order === undefined
        ? { status: 'COMPLETED', purpose: 'CUSTOMER_REPAIR' }
        : options.order,
    );
  const prisma = {
    workshopOrder: { findFirst: findOrder },
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    site: { findFirst: jest.fn().mockResolvedValue({ id: SITE }) },
    siteMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'fb-1',
      role: options.role ?? 'OWNER',
    }),
    getTenantId: jest.fn().mockResolvedValue(TENANT),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE) };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const service = new WorkshopOrderReadyEmailService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    {} as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );
  return { service, findOrder, audit };
}

describe('WorkshopOrderReadyEmailService.recordPhoneInformed', () => {
  it('writes a tenant-scoped audit row for the order with the phone channel', async () => {
    const { service, audit, findOrder } = build({});

    await service.recordPhoneInformed(ORDER);

    expect(findOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, tenant_id: TENANT, site_id: SITE },
      }),
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'WorkshopOrder',
        entityId: ORDER,
        actorUserId: 'user-1',
        source: 'workshop-order-ready-phone',
        after: { workshop_order_id: ORDER, channel: 'PHONE' },
      }),
    );
  });

  it('rejects a role outside the back office with 403 and writes nothing', async () => {
    const { service, audit } = build({ role: 'MECHANIC' });

    await expect(service.recordPhoneInformed(ORDER)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('answers 404 for an order outside the tenant or site', async () => {
    const { service, audit } = build({ order: null });

    await expect(service.recordPhoneInformed(ORDER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('answers 409 while the order is not completed', async () => {
    const { service, audit } = build({
      order: { status: 'IN_PROGRESS', purpose: 'CUSTOMER_REPAIR' },
    });

    await expect(service.recordPhoneInformed(ORDER)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
