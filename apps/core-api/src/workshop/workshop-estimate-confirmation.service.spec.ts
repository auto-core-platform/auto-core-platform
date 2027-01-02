import { EstimateApprovalChannel } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import {
  WorkshopEstimateConfirmationService,
  type EstimateConfirmationInput,
} from './workshop-estimate-confirmation.service.js';

const INPUT: EstimateConfirmationInput = {
  tenantId: 'tenant-1',
  versionId: 'version-1',
  approvalId: 'approval-1',
  channel: EstimateApprovalChannel.LINK,
  approvedAt: new Date('2026-10-20T10:00:00.000Z'),
};

function customer(overrides: Record<string, unknown> = {}) {
  return {
    id: 'customer-1',
    type: 'PRIVATE',
    first_name: 'Erika',
    last_name: 'Beispiel',
    email: 'erika@example.at',
    contact_email_ok: true,
    preferred_language: null,
    ...overrides,
  };
}

function build(customerRow = customer()) {
  const tx = {
    workshopEstimateVersion: {
      findFirst: jest.fn().mockResolvedValue({
        version: 2,
        legal_entity_id: 'entity-1',
        snapshot: {
          seller: { name: 'Werkstatt Muster GmbH' },
          totals: { total_gross: '264.00' },
        },
        estimate: {
          estimate_number: 'KV-2026-0001',
          workshop_order_id: 'order-1',
          workshop_order: { approver_kind: 'CUSTOMER', customer: customerRow },
        },
      }),
    },
    tenant: {
      findFirst: jest.fn().mockResolvedValue({ default_locale: 'de' }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const outbox = {
    enqueueInTx: jest
      .fn()
      .mockResolvedValue({ blocked: false, id: 'outbox-1', created: true }),
  };
  const wakeUps = { enqueueWakeUp: jest.fn().mockResolvedValue(undefined) };
  const service = new WorkshopEstimateConfirmationService(
    asFake<NotificationOutboxService>(outbox),
    asFake<NotificationCloudTasksService>(wakeUps),
  );
  return {
    service,
    tx,
    outbox,
    wakeUps,
    run: (input = INPUT) => service.queueInTx(tx as never, input),
  };
}

describe('WorkshopEstimateConfirmationService (AUT-3882)', () => {
  const previous = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;

  beforeEach(() => {
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
  });

  afterAll(() => {
    if (previous === undefined)
      delete process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
    else process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = previous;
  });

  it.each([EstimateApprovalChannel.LINK, EstimateApprovalChannel.PHONE])(
    'writes one mail with number, version, amount and time for a %s approval',
    async (channel) => {
      const { run, outbox } = build();

      await expect(run({ ...INPUT, channel })).resolves.toEqual({
        id: 'outbox-1',
        recipientEmail: 'erika@example.at',
      });

      expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
      const [, row] = outbox.enqueueInTx.mock.calls[0];
      expect(row).toMatchObject({
        tenantId: 'tenant-1',
        eventType: 'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED',
        occurrenceId: 'approval-1',
        recipientKey: 'customer:customer-1',
        workshopOrderId: 'order-1',
        controllerLegalEntityId: 'entity-1',
      });
      expect(row.email.recipientEmail).toBe('erika@example.at');
      expect(row.email.text).toContain('KV-2026-0001 (Version 2)');
      expect(row.email.text).toContain('264,00');
      expect(row.email.text).toContain('20.10.2026, 12:00 Uhr');
    },
  );

  it('writes the mail in the customer’s language', async () => {
    const { run, outbox } = build(customer({ preferred_language: 'en' }));

    await run();

    expect(outbox.enqueueInTx.mock.calls[0][1].email.text).toContain(
      'thank you for your order on estimate KV-2026-0001 (version 2)',
    );
  });

  it.each([
    ['unconfirmed', { contact_email_ok: false }, 'READY_EMAIL_NOT_CONFIRMED'],
    ['missing', { email: null }, 'READY_EMAIL_MISSING'],
  ])(
    'writes no mail for an %s address and records why',
    async (_name, overrides, reason) => {
      const { run, outbox, tx } = build(customer(overrides));

      await expect(run()).resolves.toBeNull();

      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          entity_id: 'approval-1',
          after: {
            workshop_estimate_version_id: 'version-1',
            reason_code: reason,
          },
        }),
      });
    },
  );

  it('records a refusal of the consent check as no mail', async () => {
    const { run, outbox, tx } = build();
    outbox.enqueueInTx.mockResolvedValue({
      blocked: true,
      reason: 'NO_CONTACT_POINT',
    });

    await expect(run()).resolves.toBeNull();
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for other channels or while customer estimate mail is off', async () => {
    const inPerson = build();
    await expect(
      inPerson.run({ ...INPUT, channel: EstimateApprovalChannel.IN_PERSON }),
    ).resolves.toBeNull();
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'false';
    const off = build();
    await expect(off.run()).resolves.toBeNull();

    for (const { outbox, tx } of [inPerson, off]) {
      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    }
  });

  it('wakes only a written row', async () => {
    const { service, wakeUps } = build();

    await service.wakeUp(null, 'tenant-1');
    await service.wakeUp('outbox-1', 'tenant-1');

    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledTimes(1);
  });
});
