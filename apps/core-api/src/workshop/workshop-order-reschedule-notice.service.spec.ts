import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopOrderRescheduleNoticeService } from './workshop-order-reschedule-notice.service.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';
const ORDER = 'order-1';
const PREVIOUS = new Date('2026-12-07T07:00:00.000Z');
const CURRENT = new Date('2026-12-09T07:00:00.000Z');

const CUSTOMER = {
  id: 'customer-1',
  contact_email_ok: true,
  email: 'susi@example.at',
  preferred_language: null,
  first_name: 'Susi',
  last_name: 'Sorglos',
  type: 'PRIVATE',
  company_name: null,
  salutation: null,
  title: null,
  title_suffix: null,
  letter_salutation: null,
};

function pendingOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER,
    order_number: 'WO-2026-0010',
    status: 'SCHEDULED',
    scheduled_start_at: CURRENT,
    reschedule_notice_from_start_at: PREVIOUS,
    customer: CUSTOMER,
    vehicle: { make: 'Audi', model: 'A4' },
    ...overrides,
  };
}

function build(
  options: {
    role?: string;
    order?: Record<string, unknown> | null;
    blocked?: boolean;
    clearedCount?: number;
    sellerName?: string;
  } = {},
) {
  const updateMany = vi
    .fn()
    .mockResolvedValue({ count: options.clearedCount ?? 1 });
  const tx = {
    workshopOrder: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.order === undefined ? pendingOrder() : options.order,
        ),
      updateMany,
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({
        legal_entity: {
          id: 'le-1',
          name: options.sellerName ?? 'Autohaus Muster GmbH',
          address_street: 'Hauptstraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          phone: '+43 1 234',
          country_iso: 'AT',
          vat_id: 'ATU12345678',
          payment_terms_days: 14,
          payment_terms_text: '14 Tage netto',
        },
      }),
    },
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
    },
  };
  const prisma = {
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    site: { findFirst: vi.fn().mockResolvedValue({ id: SITE }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'm' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'fb-1',
      role: options.role ?? 'OWNER',
    }),
    getTenantId: vi.fn().mockResolvedValue(TENANT),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue(SITE) };
  const outbox = {
    enqueueInTx: vi.fn().mockResolvedValue(
      options.blocked
        ? { blocked: true, reason: 'CONSENT_WITHDRAWN' }
        : {
            blocked: false,
            id: 'outbox-1',
            created: true,
          },
    ),
  };
  const wakeUps = { enqueueWakeUp: vi.fn().mockResolvedValue(undefined) };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const service = new WorkshopOrderRescheduleNoticeService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    outbox as never,
    wakeUps as never,
    audit as never,
  );
  return { service, tx, outbox, audit, updateMany };
}

describe('WorkshopOrderRescheduleNoticeService.record (AUT-2078)', () => {
  it('queues a tenant-scoped outbox email with the consent purpose and clears the open marker', async () => {
    const { service, outbox, updateMany, audit } = build();

    await service.record(ORDER, 'EMAIL');

    const [, input] = outbox.enqueueInTx.mock.calls[0] as [
      unknown,
      Record<string, any>,
    ];
    expect(input).toEqual(
      expect.objectContaining({
        tenantId: TENANT,
        eventType: 'WORKSHOP_APPOINTMENT_RESCHEDULED',
        channel: 'EMAIL',
        recipientKey: 'customer:customer-1',
        workshopOrderId: ORDER,
        consentPurpose: 'ORDER_COMMUNICATION',
      }),
    );
    expect(input.email.subject).toContain('WO-2026-0010');
    expect(input.email.text).toContain('Audi A4');
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: ORDER,
        tenant_id: TENANT,
        reschedule_notice_from_start_at: PREVIOUS,
      },
      data: { reschedule_notice_from_start_at: null },
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'NotificationOutbox',
        entityId: 'outbox-1',
        source: 'workshop-order-reschedule-notice-email',
      }),
      expect.anything(),
    );
  });

  it.each([
    ['after the appointment end', '2026-12-09T15:00:00.000Z', true],
    ['before the appointment end', '2026-12-08T15:00:00.000Z', false],
  ])(
    'names a promised pickup %s in the email only when it holds (AUT-4146)',
    async (_label, pickup, named) => {
      const { service, outbox, tx } = build({
        order: pendingOrder({
          scheduled_end_at: new Date('2026-12-09T09:00:00.000Z'),
          pickup_promised_at: new Date(pickup),
        }),
      });

      await service.record(ORDER, 'EMAIL');

      expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ORDER, tenant_id: TENANT, site_id: SITE },
          select: expect.objectContaining({
            scheduled_end_at: true,
            pickup_promised_at: true,
          }),
        }),
      );
      const [, input] = outbox.enqueueInTx.mock.calls[0] as [
        unknown,
        { email: { text: string } },
      ];
      expect(input.email.text.includes('Abholung zugesagt')).toBe(named);
    },
  );

  it.each(['PHONE', 'NOT_NEEDED'] as const)(
    'records %s in the audit log without an outbox row',
    async (decision) => {
      const { service, outbox, audit, updateMany } = build();

      await service.record(ORDER, decision);

      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'WorkshopOrder',
          entityId: ORDER,
          actorUserId: 'user-1',
          source: 'workshop-order-reschedule-notice',
          after: {
            workshop_order_id: ORDER,
            decision,
            previous_start_at: PREVIOUS.toISOString(),
            new_start_at: CURRENT.toISOString(),
          },
        }),
        expect.anything(),
      );
    },
  );

  it('keeps the case open and answers 422 when contact permission is withdrawn', async () => {
    const { service, audit } = build({ blocked: true });

    await expect(service.record(ORDER, 'EMAIL')).rejects.toMatchObject({
      response: { code: 'RESCHEDULE_NOTICE_CONTACT_CONSENT_BLOCKED' },
    });
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('answers 422 for an unconfirmed email address and queues nothing', async () => {
    const { service, outbox } = build({
      order: pendingOrder({
        customer: { ...CUSTOMER, contact_email_ok: false },
      }),
    });

    const failure = service.record(ORDER, 'EMAIL');
    await expect(failure).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(failure).rejects.toMatchObject({
      response: {
        code: 'RESCHEDULE_NOTICE_EMAIL_BLOCKED',
        reason: 'READY_EMAIL_NOT_CONFIRMED',
      },
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('answers 409 when the customer was already informed', async () => {
    const { service, audit } = build({
      order: pendingOrder({ reschedule_notice_from_start_at: null }),
    });

    await expect(service.record(ORDER, 'PHONE')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it.each(['INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED'])(
    'answers 409 RESCHEDULE_NOTICE_NOT_SCHEDULED on %s and writes nothing (AUT-2649)',
    async (status) => {
      const { service, audit, outbox, updateMany } = build({
        order: pendingOrder({ status }),
      });

      await expect(service.record(ORDER, 'NOT_NEEDED')).rejects.toMatchObject({
        response: { code: 'RESCHEDULE_NOTICE_NOT_SCHEDULED' },
      });
      expect(audit.recordTenantMutation).not.toHaveBeenCalled();
      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    },
  );

  it('answers 409 for a double click that lost the race', async () => {
    const { service } = build({ clearedCount: 0 });

    await expect(service.record(ORDER, 'NOT_NEEDED')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('answers 404 for an order outside the tenant or site', async () => {
    const { service } = build({ order: null });

    await expect(service.record(ORDER, 'PHONE')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects a role outside the back office with 403 and writes nothing', async () => {
    const { service, updateMany, audit } = build({ role: 'MECHANIC' });

    await expect(service.record(ORDER, 'PHONE')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(updateMany).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});

describe('WorkshopOrderRescheduleNoticeService.preview (AUT-4132)', () => {
  it('returns the text "E-Mail senden" queues and changes nothing', async () => {
    const order = pendingOrder({
      vehicle: { make: 'Audi', model: 'A4', plate: 'W-10037T' },
      reported_issue: 'Service',
    });
    const sent = build({ order });
    await sent.service.record(ORDER, 'EMAIL');
    const queued = sent.outbox.enqueueInTx.mock.calls[0][1].email;

    const { service, outbox, updateMany, tx } = build({ order });
    await expect(service.preview(ORDER)).resolves.toEqual({
      subject: queued.subject,
      text: queued.text,
    });
    expect(queued.text).toContain(
      'Alter Termin: Montag, 07.12.2026, 08:00 Uhr',
    );
    expect(queued.text).toContain(
      'Neuer Termin: Mittwoch, 09.12.2026, 08:00 Uhr',
    );
    expect(queued.text).toContain(
      [
        'Fahrzeug: Audi A4',
        'Kennzeichen: W-10037T',
        'Anlass: Service',
        '',
        'Autohaus Muster GmbH',
        'Hauptstraße 1, 1010 Wien',
        'Telefon: +43 1 234',
      ].join('\n'),
    );
    expect(queued.calendar).toContain('DTSTART:20261209T070000Z');
    expect(queued.text).toContain('Guten Tag Susi Sorglos,');
    expect(queued.calendar).toContain('UID:workshop-order-1@autocore');
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, tenant_id: TENANT, site_id: SITE },
      }),
    );
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an order outside the tenant or site', async () => {
    const { service } = build({ order: null });
    await expect(service.preview(ORDER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 409 when nothing is pending', async () => {
    const { service } = build({
      order: pendingOrder({ reschedule_notice_from_start_at: null }),
    });
    await expect(service.preview(ORDER)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('answers 403 for a role outside the back office', async () => {
    const { service } = build({ role: 'MECHANIC' });
    await expect(service.preview(ORDER)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('WorkshopOrderRescheduleNoticeService.status (AUT-4147)', () => {
  const contactable = {
    ...CUSTOMER,
    phone: '+43 660 1234567',
    further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
  };

  function withConsent(
    customer: Record<string, unknown>,
    events: unknown[] = [],
  ) {
    const built = build({ order: pendingOrder({ customer }) });
    Object.assign(built.tx, {
      legalEntity: { findFirst: vi.fn().mockResolvedValue({ id: 'le-1' }) },
      customer: { findFirst: vi.fn().mockResolvedValue(customer) },
      customerCommunicationState: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      customerConsent: { findMany: vi.fn().mockResolvedValue(events) },
    });
    return built;
  }

  it('returns both appointments and the contact data, scoped to tenant and site', async () => {
    const { service, tx, outbox, updateMany } = withConsent(contactable);

    await expect(service.status(ORDER)).resolves.toEqual({
      pending: true,
      previousStartAt: PREVIOUS.toISOString(),
      newStartAt: CURRENT.toISOString(),
      timeZone: 'Europe/Vienna',
      phone: '+43 660 1234567',
      further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
      email: 'susi@example.at',
      emailBlock: null,
    });
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER, tenant_id: TENANT, site_id: SITE },
      }),
    );
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['NO_CONSENT', { contact_email_ok: false }],
    ['NO_ADDRESS', { email: null, contact_email_ok: false }],
    ['INVALID_ADDRESS', { email: 'Susi <susi@example.at>' }],
  ])('names %s as the reason no email can go out', async (block, change) => {
    const { service } = withConsent({ ...contactable, ...change });

    await expect(service.status(ORDER)).resolves.toMatchObject({
      emailBlock: block,
    });
  });

  it('names a processing restriction from the outbox contact check', async () => {
    const built = withConsent(contactable);
    Object.assign(built.tx, {
      customerCommunicationState: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ processing_status: 'RESTRICTED' }),
      },
    });

    await expect(built.service.status(ORDER)).resolves.toMatchObject({
      emailBlock: 'PROCESSING_RESTRICTED',
    });
  });

  it('answers pending: false instead of an error when nothing is left to tell', async () => {
    const { service } = build({
      order: pendingOrder({ reschedule_notice_from_start_at: null }),
    });

    await expect(service.status(ORDER)).resolves.toEqual({ pending: false });
  });

  it('answers 404 outside the tenant or site and 403 outside the back office', async () => {
    await expect(
      build({ order: null }).service.status(ORDER),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      build({ role: 'MECHANIC' }).service.status(ORDER),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
