import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { WorkshopAppointmentConfirmationService } from './workshop-appointment-confirmation.service.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    order_number: 'WO-2026-0015',
    status: 'SCHEDULED',
    scheduled_start_at: new Date('2026-12-09T08:30:00.000Z'),
    customer: {
      id: 'c-1',
      contact_email_ok: true,
      email: 'kunde@example.com',
      preferred_language: null,
    },
    vehicle: { make: 'VW', model: 'Golf' },
    ...overrides,
  };
}

function build(options: {
  role?: string;
  order?: ReturnType<typeof order> | null;
  blocked?: boolean;
  created?: boolean;
}) {
  const findOrder = jest
    .fn()
    .mockResolvedValue(options.order === undefined ? order() : options.order);
  const tx = {
    workshopOrder: { findFirst: findOrder },
    site: {
      findFirst: jest.fn().mockResolvedValue({
        timezone: 'Europe/Vienna',
        legal_entity: { id: 'le-1', name: 'Werkstatt Muster', email: null },
      }),
    },
    tenant: {
      findFirst: jest.fn().mockResolvedValue({ default_locale: 'de' }),
    },
  };
  const prisma = {
    ...tx,
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }),
      findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }),
    },
    siteMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }) },
    tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'tm' }) },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'fb-1',
      role: options.role ?? 'SALES',
    }),
    getTenantId: jest.fn().mockResolvedValue(TENANT),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE) };
  const outbox = {
    enqueueInTx: jest.fn().mockResolvedValue(
      options.blocked
        ? { blocked: true, reason: 'NO_CONSENT' }
        : {
            blocked: false,
            id: 'outbox-1',
            created: options.created ?? true,
          },
    ),
  };
  const wakeUps = { enqueueWakeUp: jest.fn().mockResolvedValue(undefined) };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const service = new WorkshopAppointmentConfirmationService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    outbox as never,
    wakeUps as never,
    audit as never,
  );
  return { service, outbox, wakeUps, audit, findOrder };
}

describe('WorkshopAppointmentConfirmationService.send', () => {
  it('queues a tenant-scoped, consent-checked customer email and wakes the worker', async () => {
    const { service, outbox, wakeUps, audit, findOrder } = build({});

    await expect(service.send('order-1')).resolves.toEqual({
      status: 'QUEUED',
      skip_reason: null,
    });

    expect(findOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: TENANT, site_id: SITE },
      }),
    );
    expect(outbox.enqueueInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId: TENANT,
        eventType: 'WORKSHOP_APPOINTMENT_CONFIRMATION',
        channel: 'EMAIL',
        recipientKey: 'customer:c-1',
        workshopOrderId: 'order-1',
        consentPurpose: 'ORDER_COMMUNICATION',
        controllerLegalEntityId: 'le-1',
      }),
    );
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'outbox-1',
      tenantId: TENANT,
    });
  });

  it('writes nothing new and does not wake the worker for a repeat of the same appointment', async () => {
    const { service, wakeUps, audit } = build({ created: false });
    await expect(service.send('order-1')).resolves.toEqual({
      status: 'QUEUED',
      skip_reason: null,
    });
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
    expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
  });

  it('skips with CONSENT_BLOCKED when the customer may not be contacted', async () => {
    const { service, wakeUps } = build({ blocked: true });
    await expect(service.send('order-1')).resolves.toEqual({
      status: 'SKIPPED',
      skip_reason: 'CONSENT_BLOCKED',
    });
    expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
  });

  it('skips with EMAIL_MISSING and queues nothing when the customer has no address', async () => {
    const { service, outbox } = build({
      order: order({
        customer: {
          id: 'c-1',
          contact_email_ok: true,
          email: null,
          preferred_language: null,
        },
      }),
    });
    await expect(service.send('order-1')).resolves.toEqual({
      status: 'SKIPPED',
      skip_reason: 'EMAIL_MISSING',
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('answers 409 for an order that is not scheduled', async () => {
    const { service } = build({ order: order({ status: 'INTAKE' }) });
    await expect(service.send('order-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('confirms the next visit of an order whose car is with the customer (AUT-4621)', async () => {
    const { service, outbox } = build({
      order: order({
        status: 'IN_PROGRESS',
        car_with_customer_since: new Date(),
      }),
    });
    await service.send('order-1');
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for an order outside the tenant or site', async () => {
    const { service, outbox } = build({ order: null });
    await expect(service.send('order-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('answers 403 for a role outside the back office', async () => {
    const { service, outbox } = build({ role: 'MECHANIC' });
    await expect(service.send('order-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });
});
