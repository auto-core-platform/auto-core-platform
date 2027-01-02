import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import { readyAtLegalEntity } from './workshop-estimate.service.spec.support.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';
const ORDER = 'order-1';

function build(options: {
  role?: string;
  order?: { status: string; purpose: string } | null;
  enqueue?: Mock;
  existingPhoneAudit?: { occurred_at: Date } | null;
}) {
  const findOrder = vi
    .fn()
    .mockResolvedValue(
      options.order === undefined
        ? { status: 'COMPLETED', purpose: 'CUSTOMER_REPAIR' }
        : options.order,
    );
  const prisma = {
    workshopOrder: { findFirst: findOrder },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    site: { findFirst: vi.fn().mockResolvedValue({ id: SITE }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'm' }) },
    auditLog: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.existingPhoneAudit ?? null),
    },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'fb-1',
      role: options.role ?? 'OWNER',
    }),
    getTenantId: vi.fn().mockResolvedValue(TENANT),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue(SITE) };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const service = new WorkshopOrderReadyEmailService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    { enqueueInTx: options.enqueue ?? vi.fn() } as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );
  return { service, findOrder, audit, prisma };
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

  it('records the call only once: a second call writes no second audit row (AUT-2509)', async () => {
    const { service, audit, prisma } = build({
      existingPhoneAudit: { occurred_at: new Date('2026-12-14T13:00:00.000Z') },
    });

    await service.recordPhoneInformed(ORDER);

    expect(prisma.auditLog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT,
          entity_id: ORDER,
          source: 'workshop-order-ready-phone',
        }),
      }),
    );
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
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

describe('WorkshopOrderReadyEmailService.onOrderCompletedInTx (AUT-2624)', () => {
  const OCCURRED_AT = new Date('2026-01-02T03:04:05.000Z');

  function completionTx(customer: {
    contact_email_ok: boolean;
    email: string | null;
  }) {
    return {
      workshopOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: ORDER,
          order_number: 'WO-1',
          status: 'COMPLETED',
          purpose: 'CUSTOMER_REPAIR',
          customer: {
            id: 'c-1',
            type: 'PRIVATE',
            first_name: 'Max',
            last_name: 'Muster',
            ...customer,
          },
          vehicle: { make: 'Skoda', model: 'Octavia' },
        }),
      },
      site: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ legal_entity: readyAtLegalEntity() }),
      },
      tenant: {
        findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    };
  }

  const INPUT = {
    tenantId: TENANT,
    siteId: SITE,
    orderId: ORDER,
    occurredAt: OCCURRED_AT,
  };

  it('audits who triggered the customer email and when', async () => {
    const enqueue = vi
      .fn()
      .mockResolvedValue({ id: 'outbox-1', created: false, blocked: false });
    const { service, audit } = build({ enqueue });
    const tx = completionTx({
      contact_email_ok: true,
      email: 'kunde@example.test',
    });

    const outboxId = await service.onOrderCompletedInTx(tx as never, {
      ...INPUT,
      explicit: true,
    });

    expect(outboxId).toBe('outbox-1');
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'NotificationOutbox',
        entityId: 'outbox-1',
        actorUserId: 'user-1',
        after: expect.objectContaining({
          workshop_order_id: ORDER,
          triggered_by_user_id: 'user-1',
          triggered_at: '2026-01-02T03:04:05.000Z',
        }),
      }),
      tx,
    );
  });

  it('refuses an explicit choice without a confirmed address with READY_EMAIL_BLOCKED and audits nothing', async () => {
    const enqueue = vi.fn();
    const { service, audit } = build({ enqueue });
    const tx = completionTx({
      contact_email_ok: false,
      email: 'kunde@example.test',
    });

    const attempt = service.onOrderCompletedInTx(tx as never, {
      ...INPUT,
      explicit: true,
    });

    await expect(attempt).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(attempt).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'READY_EMAIL_BLOCKED' }),
    });
    expect(enqueue).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
