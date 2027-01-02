import { describe, expect, it, vi } from 'vitest';
import {
  batchMatchStatuses,
  findCustomerMatch,
} from './online-booking-match.js';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

/** AUT-4698: an erased record is no match and cannot be booked on; a returning person is a new customer. */
const erased = {
  findMany: vi.fn().mockResolvedValue([{ entity_id: 'c-erased' }]),
};
const holder = {
  id: 'c-erased',
  first_name: 'Anna',
  last_name: 'Mayr',
  company_name: null,
};
const request = {
  email_normalized: 'anna@example.com',
  customer_name: 'Anna Mayr',
  phone: null,
  plate_normalized: 'W1AA',
};

describe('online booking and an erased customer (AUT-4698)', () => {
  it('matches neither by e-mail nor by phone or plate', async () => {
    const findMany = vi.fn().mockResolvedValue([holder]);

    const result = await findCustomerMatch(
      { auditLog: erased, customer: { findMany } } as never,
      't-1',
      request,
    );

    expect(result).toEqual({ exact: null, candidates: [] });
  });

  it('shows the requester as new in the request list', async () => {
    const stored = {
      ...holder,
      email: 'anna@example.com',
      phone_digits: null,
      further_phone_digits: null,
      vehicles: [],
    };

    const [status] = await batchMatchStatuses(
      {
        auditLog: erased,
        customer: { findMany: vi.fn().mockResolvedValue([stored]) },
        vehicle: { findMany: vi.fn().mockResolvedValue([]) },
      } as never,
      't-1',
      [request],
    );

    expect(status.customerStatus).toBe('NEW');
  });

  it('refuses to accept a request onto an erased customer and creates no order', async () => {
    const tx = {
      auditLog: erased,
      $queryRaw: vi.fn().mockResolvedValue([{ id: 's-1', is_active: true }]),
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'db-u-1' }) },
      workshopBookingRequest: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: vi.fn().mockResolvedValue({
          ...request,
          id: 'r-1',
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
          scheduled_end_at: new Date('2026-12-14T09:00:00Z'),
        }),
      },
      workshopOrder: { create: vi.fn() },
    };
    const service = new OnlineBookingDecisionService(
      {
        $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      } as never,
      {
        getTenantId: () => Promise.resolve('t-1'),
        getAuthenticatedUser: () => ({ userId: 'u-1' }),
      } as never,
      { getSiteId: () => Promise.resolve('s-1') } as never,
      {} as never,
      {} as never,
      {} as never,
      { recordTenantMutation: vi.fn() } as never,
    );

    await expect(
      service.accept(
        'r-1',
        { customerId: 'c-erased' },
        new Date('2026-12-10T10:00:00Z'),
      ),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_ERASED' } });
    expect(tx.workshopOrder.create).not.toHaveBeenCalled();
  });
});
