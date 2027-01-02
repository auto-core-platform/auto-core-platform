import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureMessage = vi.fn();
vi.doMock('@sentry/node', () => ({ captureMessage }));
const { OnlineBookingMailBrakes } =
  await import('./online-booking-mail-brakes.js');

describe('OnlineBookingMailBrakes pending warning (AUT-3783)', () => {
  const brakes = new OnlineBookingMailBrakes({} as never, {} as never);
  const site = { tenantId: 'tenant-1', siteId: 'site-1' };

  beforeEach(() => {
    captureMessage.mockClear();
  });

  it('WHEN a site holds 499 unverified requests THEN no warning is sent', () => {
    brakes.warnOnPendingRequests(site, 499);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('WHEN a site reaches 500 unverified requests THEN Sentry gets one warning without personal data', () => {
    brakes.warnOnPendingRequests(site, 500);
    expect(captureMessage).toHaveBeenCalledWith(
      'online booking: many unverified requests at one site',
      {
        level: 'warning',
        tags: { tenant_id: 'tenant-1', site_id: 'site-1' },
        fingerprint: ['online-booking-pending', 'site-1'],
      },
    );
  });
});
