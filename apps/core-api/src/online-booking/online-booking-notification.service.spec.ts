import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationChannel } from '@prisma/client';
import { OnlineBookingNotificationService } from './online-booking-notification.service.js';

const IDS = { tenantId: 't-1', siteId: 's-1', requestId: 'r-1' };

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r-1',
    status: 'ACCEPTED',
    verified_at: new Date('2026-12-10T08:00:00Z'),
    email: 'kunde@example.com',
    customer_name: 'Max Mustermann',
    plate: 'W 123 AB',
    locale: 'de',
    scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
    requested_start_at: null,
    hold_expires_at: new Date('2026-12-11T13:30:00Z'),
    appointment_type: { name: 'Inspection' },
    site: {
      timezone: 'Europe/Vienna',
      address_street: null,
      address_zip: null,
      address_city: null,
      legal_entity: {
        id: 'le-1',
        name: 'Werkstatt Muster',
        email: 'office@werkstatt.example',
        phone: '+43 1 234567',
        address_street: 'Hauptstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
      },
    },
    ...overrides,
  };
}

describe('OnlineBookingNotificationService', () => {
  const outbox = { enqueueInTx: vi.fn() };
  const wakeUps = { enqueueWakeUp: vi.fn() };
  const tx = {
    tenant: { findFirst: vi.fn() },
    workshopBookingRequest: { findFirst: vi.fn() },
  };
  let service: OnlineBookingNotificationService;

  beforeEach(() => {
    vi.resetAllMocks();
    tx.tenant.findFirst.mockResolvedValue({ online_booking_enabled: true });
    tx.workshopBookingRequest.findFirst.mockResolvedValue(requestRow());
    outbox.enqueueInTx.mockResolvedValue({
      blocked: false,
      id: 'o-1',
      created: true,
    });
    wakeUps.enqueueWakeUp.mockResolvedValue(undefined);
    service = new OnlineBookingNotificationService(
      outbox as never,
      wakeUps as never,
    );
  });

  const accept = () => service.enqueueAcceptedInTx(tx as never, IDS);
  const reject = (
    reason: 'NO_CAPACITY' | 'EXPIRED' | 'ONLINE_BOOKING_DISABLED',
  ) => service.enqueueRejectedInTx(tx as never, { ...IDS, reason });

  it('enqueues one EMAIL confirmation keyed by the request, with no personal data in the key', async () => {
    await expect(accept()).resolves.toEqual({
      status: 'queued',
      outboxId: 'o-1',
      created: true,
    });
    const input = outbox.enqueueInTx.mock.calls[0][1];
    expect(input.channel).toBe(NotificationChannel.EMAIL);
    expect(input.eventType).toBe('ONLINE_BOOKING_ACCEPTED');
    expect(input.occurrenceId).toBe('r-1');
    expect(input.recipientKey).toBe('online-booking-request:r-1');
    expect(JSON.stringify(input.payload)).not.toContain('example.com');
    expect(input.email.recipientEmail).toBe('kunde@example.com');
    expect(input.email.text).toContain('Hauptstraße 1, 1010 Wien');
  });

  it('reports a retried accept as not created, so no second wake-up goes out', async () => {
    outbox.enqueueInTx.mockResolvedValue({
      blocked: false,
      id: 'o-1',
      created: false,
    });
    const result = await accept();
    await service.wakeUp(result, IDS.tenantId);
    expect(result).toMatchObject({ status: 'queued', created: false });
    expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
  });

  it('wakes the worker once for a new row and survives a failing wake-up', async () => {
    wakeUps.enqueueWakeUp.mockRejectedValue(new Error('cloud tasks down'));
    const result = await accept();
    await expect(service.wakeUp(result, IDS.tenantId)).resolves.toBeUndefined();
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledWith({
      outboxId: 'o-1',
      tenantId: 't-1',
    });
  });

  it('AUT-3791: WHEN the request kept a requested start THEN the mail names it next to the booked one', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ requested_start_at: new Date('2026-12-13T13:00:00Z') }),
    );
    await accept();
    const { subject, text } = outbox.enqueueInTx.mock.calls[0][1].email;
    expect(subject).toContain('09:00');
    expect(subject).toContain('14:00');
    expect(text).toContain('nicht möglich');
  });

  it('AUT-3777: an attached request names the dropped wish and confirms no appointment', async () => {
    // A stored requested start (attach with another slot, API only) must not turn it into the moved-time mail.
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ requested_start_at: new Date('2026-12-13T13:00:00Z') }),
    );
    await service.enqueueAcceptedInTx(tx as never, {
      ...IDS,
      attached: {
        appointmentAt: null,
        wishAt: new Date('2027-01-12T08:00:00Z'),
      },
    });
    const { email } = outbox.enqueueInTx.mock.calls[0][1];
    expect(email.text).toContain('12. Jänner 2027 um 09:00 entfällt');
    expect(email.subject).not.toContain('Terminbestätigung');
    expect(email.text).not.toContain('stattdessen');
  });

  it('sends the English template for an English request', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ locale: 'en' }),
    );
    await accept();
    expect(outbox.enqueueInTx.mock.calls[0][1].email.documentLocale).toBe('en');
  });

  it('writes no row for a request that never passed the OTP', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ verified_at: null }),
    );
    await expect(accept()).resolves.toEqual({
      status: 'skipped',
      reason: 'NOT_VERIFIED',
    });
    await expect(reject('EXPIRED')).resolves.toMatchObject({
      reason: 'NOT_VERIFIED',
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('writes no confirmation unless the request is ACCEPTED', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ status: 'HELD' }),
    );
    await expect(accept()).resolves.toMatchObject({ reason: 'WRONG_STATUS' });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it.each(['REJECTED', 'EXPIRED'])(
    'enqueues the notice for a %s request with the reason in the payload',
    async (status) => {
      tx.workshopBookingRequest.findFirst.mockResolvedValue(
        requestRow({ status }),
      );
      await expect(reject('NO_CAPACITY')).resolves.toMatchObject({
        status: 'queued',
      });
      const input = outbox.enqueueInTx.mock.calls[0][1];
      expect(input.eventType).toBe('ONLINE_BOOKING_REJECTED');
      expect(input.payload).toEqual({
        request_id: 'r-1',
        reason: 'NO_CAPACITY',
      });
    },
  );

  it.each([
    ['REJECTED', 'NO_CAPACITY'],
    ['EXPIRED', 'EXPIRED'],
  ] as const)(
    'AUT-3793: WHEN a request is %s THEN the notice names the customer, type, requested time and plate',
    async (status, reason) => {
      tx.workshopBookingRequest.findFirst.mockResolvedValue(
        requestRow({ status }),
      );
      await reject(reason);
      const { text } = outbox.enqueueInTx.mock.calls[0][1].email;
      expect(text).toContain('Guten Tag Max Mustermann,');
      expect(text).toMatch(
        /Angefragter Termin: .*14\. Dezember 2026 um 09:00\nArt: Inspection\nKennzeichen: W 123 AB/,
      );
    },
  );

  it('AUT-3803: WHEN a request is HELD THEN one received mail is keyed by the request', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ status: 'HELD' }),
    );
    await expect(
      service.enqueueReceivedInTx(tx as never, IDS),
    ).resolves.toMatchObject({ status: 'queued' });
    const input = outbox.enqueueInTx.mock.calls[0][1];
    expect(input.eventType).toBe('ONLINE_BOOKING_RECEIVED');
    expect(input.tenantId).toBe('t-1');
    expect(input.occurrenceId).toBe('r-1');
    expect(input.email.subject).toContain('noch nicht bestätigt');
  });

  it.each([
    ['not verified yet', { status: 'HELD', verified_at: null }, 'NOT_VERIFIED'],
    ['already accepted', { status: 'ACCEPTED' }, 'WRONG_STATUS'],
    [
      'without a hold',
      { status: 'HELD', hold_expires_at: null },
      'NOT_BUILDABLE',
    ],
  ])(
    'AUT-3803: writes no received mail for a request %s',
    async (_name, overrides, reason) => {
      tx.workshopBookingRequest.findFirst.mockResolvedValue(
        requestRow(overrides),
      );
      await expect(
        service.enqueueReceivedInTx(tx as never, IDS),
      ).resolves.toEqual({ status: 'skipped', reason });
      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    },
  );

  it('AUT-3793: reads the request inside the tenant and site of the caller', async () => {
    await accept();
    expect(tx.workshopBookingRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r-1', tenant_id: 't-1', site_id: 's-1' },
      }),
    );
  });

  it('writes no notice for a HELD request', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ status: 'HELD' }),
    );
    await expect(reject('NO_CAPACITY')).resolves.toMatchObject({
      reason: 'WRONG_STATUS',
    });
  });

  describe('flag online_booking off', () => {
    beforeEach(() => {
      tx.tenant.findFirst.mockResolvedValue({ online_booking_enabled: false });
      tx.workshopBookingRequest.findFirst.mockResolvedValue(
        requestRow({ status: 'EXPIRED' }),
      );
    });

    it('sends no confirmation and no ordinary notice', async () => {
      await expect(accept()).resolves.toEqual({
        status: 'skipped',
        reason: 'FLAG_OFF',
      });
      await expect(reject('NO_CAPACITY')).resolves.toMatchObject({
        reason: 'FLAG_OFF',
      });
      await expect(reject('EXPIRED')).resolves.toMatchObject({
        reason: 'FLAG_OFF',
      });
      expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    });

    it('still closes verified holds with the ONLINE_BOOKING_DISABLED notice (ADR-0041 F4)', async () => {
      await expect(reject('ONLINE_BOOKING_DISABLED')).resolves.toMatchObject({
        status: 'queued',
      });
    });
  });

  it('skips an unusable recipient address and an unwritable template', async () => {
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ email: 'a@example.com, b@example.com' }),
    );
    await expect(accept()).resolves.toMatchObject({ reason: 'NO_RECIPIENT' });
    // AUT-3782: an anonymised request is never written to, e.g. when its order is cancelled later.
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ email: 'anonymisiert@erased.invalid' }),
    );
    await expect(accept()).resolves.toMatchObject({ reason: 'NO_RECIPIENT' });
    tx.workshopBookingRequest.findFirst.mockResolvedValue(
      requestRow({ scheduled_start_at: null }),
    );
    await expect(accept()).resolves.toMatchObject({ reason: 'NOT_BUILDABLE' });
    tx.workshopBookingRequest.findFirst.mockResolvedValue(null);
    await expect(accept()).resolves.toMatchObject({ reason: 'NOT_FOUND' });
  });
});
