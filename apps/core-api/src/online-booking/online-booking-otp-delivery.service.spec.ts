import { describe, expect, it, vi } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import { OutboxOnlineBookingOtpDelivery } from './online-booking-otp-delivery.service.js';

const MESSAGE = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  requestId: 'request-1',
  email: 'kunde@example.com',
  code: '042137',
  locale: 'de',
};

function setup(options: { created?: boolean; blocked?: boolean } = {}) {
  const tx = {};
  const prisma = {
    site: {
      findFirst: vi.fn().mockResolvedValue({
        address_street: 'Hauptstrasse 1',
        address_zip: '1010',
        address_city: 'Wien',
        legal_entity: {
          name: 'Werkstatt Muster',
          email: null,
          phone: '+43 1 234567',
          address_street: null,
          address_zip: null,
          address_city: null,
        },
      }),
    },
    $transaction: vi.fn((fn: (client: unknown) => unknown) => fn(tx)),
  };
  const outbox = {
    enqueueInTx: vi.fn().mockResolvedValue(
      options.blocked
        ? { blocked: true, reason: 'NO_CONSENT' }
        : {
            blocked: false,
            id: 'outbox-1',
            created: options.created ?? true,
          },
    ),
  };
  const wakeUps = { enqueueWakeUp: vi.fn().mockResolvedValue(undefined) };
  const delivery = new OutboxOnlineBookingOtpDelivery(
    prisma as never,
    outbox as never,
    wakeUps as never,
  );
  return { delivery, prisma, outbox, wakeUps, tx };
}

describe('OutboxOnlineBookingOtpDelivery', () => {
  it('writes one tenant-scoped email row per request and wakes the worker', async () => {
    const { delivery, prisma, outbox, wakeUps, tx } = setup();
    await delivery.deliver(MESSAGE);
    expect(prisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'site-1', tenant_id: 'tenant-1' },
      }),
    );
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
    const [txArg, input] = outbox.enqueueInTx.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(txArg).toBe(tx);
    expect(input).toMatchObject({
      tenantId: 'tenant-1',
      eventType: NotificationEventType.ONLINE_BOOKING_OTP,
      occurrenceId: 'request-1',
      channel: 'EMAIL',
    });
    expect((input.email as { text: string }).text).toContain('042137');
    expect((input.email as { text: string }).text).toContain('+43 1 234567');
    expect((input.email as { text: string }).text).toContain(
      'Hauptstrasse 1, 1010 Wien',
    );
    expect(JSON.stringify(input.payload)).not.toContain('042137');
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'outbox-1',
      tenantId: 'tenant-1',
    });
  });

  it('AUT-2331: a resend uses its own occurrence, so it writes a new row', async () => {
    const { delivery, outbox } = setup();
    await delivery.deliver({ ...MESSAGE, sequence: 2 });
    const [, input] = outbox.enqueueInTx.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(input.occurrenceId).toBe('request-1:2');
  });

  it('falls back to the legal entity address when the site has none', async () => {
    const { delivery, prisma, outbox } = setup();
    prisma.site.findFirst.mockResolvedValue({
      address_street: null,
      address_zip: null,
      address_city: null,
      legal_entity: {
        name: 'Werkstatt Muster',
        email: null,
        phone: null,
        address_street: 'Ringstrasse 2',
        address_zip: '4020',
        address_city: 'Linz',
      },
    });
    await delivery.deliver(MESSAGE);
    const [, input] = outbox.enqueueInTx.mock.calls[0] as [
      unknown,
      { email: { text: string } },
    ];
    expect(input.email.text).toContain('Ringstrasse 2, 4020 Linz');
  });

  it('is idempotent: a repeated delivery finds the first row and wakes nobody', async () => {
    const { delivery, wakeUps } = setup({ created: false });
    await delivery.deliver(MESSAGE);
    expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
  });

  it('fails when the row is blocked, so the customer is not told a code was sent', async () => {
    const { delivery } = setup({ blocked: true });
    await expect(delivery.deliver(MESSAGE)).rejects.toThrow('blocked');
  });
});
