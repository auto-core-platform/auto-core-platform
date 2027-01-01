import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

describe('OnlineBookingDecisionService service adviser (AUT-4906)', () => {
  it('books an accepted request without one, whoever accepts it', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'wo-1' });
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
      site: { findFirst: jest.fn().mockResolvedValue(null) },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      customer: { findFirst: jest.fn().mockResolvedValue(null) },
      financeSettings: {
        upsert: jest.fn(),
        findFirst: jest
          .fn()
          .mockResolvedValue({ workshop_order_prefix: 'WO-' }),
        updateMany: jest.fn(),
        update: jest.fn().mockResolvedValue({
          next_workshop_order_number: 2,
          workshop_order_prefix: 'WO-',
        }),
      },
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create,
      },
    };
    const service = new OnlineBookingDecisionService(
      ...([] as unknown as ConstructorParameters<
        typeof OnlineBookingDecisionService
      >),
    );
    Object.assign(service, {
      scheduleService: {
        assertCanBook: jest.fn().mockResolvedValue({
          bayId: 'bay-1',
          mechanicId: null,
          start: new Date(),
          end: new Date(),
        }),
      },
      domainEventStore: { appendInTx: jest.fn() },
    });

    await (
      service as unknown as {
        createOrder: (...args: unknown[]) => Promise<unknown>;
      }
    ).createOrder(
      tx,
      'tenant-1',
      'site-1',
      { vehicleId: 'v-1', customerId: 'c-1' },
      null,
    );

    expect(create.mock.calls[0][0].data.service_advisor_id).toBeNull();
  });
});
