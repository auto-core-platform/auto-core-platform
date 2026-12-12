import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

type ResolveCustomer = (
  tx: unknown,
  tenantId: string,
  request: unknown,
  dto: unknown,
) => Promise<string>;

function resolver() {
  const service = new OnlineBookingDecisionService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return (
    service as unknown as { resolveCustomer: ResolveCustomer }
  ).resolveCustomer.bind(service);
}

function buildTx() {
  return {
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'cust-new' }),
    },
  };
}

const request = (customer_name: string) => ({
  customer_name,
  email_normalized: 'a@example.com',
  phone: null,
});

describe('OnlineBookingDecisionService.resolveCustomer name rule (AUT-2229)', () => {
  it('rejects a blank requester name with CUSTOMER_NAME_REQUIRED and creates no customer', async () => {
    const tx = buildTx();
    await expect(
      resolver()(tx, 'tenant-1', request('   '), {}),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_NAME_REQUIRED' } });
    expect(tx.customer.create).not.toHaveBeenCalled();
  });

  it('creates the customer for a real name', async () => {
    const tx = buildTx();
    await expect(
      resolver()(tx, 'tenant-1', request('Lena Huber'), {}),
    ).resolves.toBe('cust-new');
    expect(tx.customer.create).toHaveBeenCalledTimes(1);
  });
});
