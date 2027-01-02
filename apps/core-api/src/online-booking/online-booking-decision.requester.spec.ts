import { describe, expect, it, vi } from 'vitest';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

const NOW = new Date('2026-12-10T10:00:00Z');
const PHONE = '+43 699 11122233';

const HELD = {
  id: 'r-1',
  customer_name: 'Petra Mustermann',
  email_normalized: 'max@example.at',
  phone: PHONE,
  plate: 'W 1 AB',
  plate_normalized: 'W1AB',
  message: 'Wann fertig?',
  appointment_type_id: 'type-1',
  bay_id: 'bay-1',
  scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
  scheduled_end_at: new Date('2026-12-14T09:00:00Z'),
};

const CUSTOMER = {
  id: 'cust-max',
  first_name: 'Max',
  last_name: 'Mustermann',
  company_name: null,
  phone: '0664 1234567',
};

function setup(callbackPhone: string | null, permissions: string[] = []) {
  const tx = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'db-u-1' }) },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 's-1', is_active: true }]),
    workshopBookingRequest: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue(HELD),
    },
    workshopAppointmentType: {
      findFirst: vi.fn().mockResolvedValue({ name: 'Service' }),
    },
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'order-1',
        order_number: 'WO-1',
        notes: null,
        scheduled_start_at: null,
        callback_phone: callbackPhone,
        customer: CUSTOMER,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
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
    {
      enqueueAcceptedInTx: vi.fn().mockResolvedValue({}),
      wakeUp: vi.fn(),
    } as never,
    { recordTenantMutation: vi.fn() } as never,
    {
      resolve: vi
        .fn()
        .mockResolvedValue({ permissions: new Set(permissions) }),
    } as never,
  );
  return { service, tx };
}

const attachData = (tx: ReturnType<typeof setup>['tx']) =>
  tx.workshopOrder.updateMany.mock.calls[0][0] as {
    where: object;
    data: { notes: string; callback_phone?: string };
  };

describe('OnlineBookingDecisionService attach keeps the requester (AUT-3778)', () => {
  it('writes name and number into the note and fills an empty callback number, scoped by tenant and site', async () => {
    const { service, tx } = setup(null);
    await service.accept(
      'r-1',
      { attachToOrderId: 'order-1', confirmOtherRequester: true },
      NOW,
    );
    expect(attachData(tx).where).toMatchObject({
      tenant_id: 't-1',
      site_id: 's-1',
    });
    expect(attachData(tx).data).toEqual({
      notes: `Online-Buchungsanfrage: Service: Wann fertig? · Angefragt von Petra Mustermann · ${PHONE}`,
      callback_phone: PHONE,
    });
  });

  it('never overwrites an existing callback number', async () => {
    const { service, tx } = setup('0660 999');
    await service.accept(
      'r-1',
      { attachToOrderId: 'order-1', confirmOtherRequester: true },
      NOW,
    );
    expect(attachData(tx).data).not.toHaveProperty('callback_phone');
    expect(attachData(tx).data.notes).toContain(PHONE);
  });
});

describe('OnlineBookingDecisionService attach for another person (AUT-3816)', () => {
  it('answers 409 with a code and writes nothing without the confirmation', async () => {
    const { service, tx } = setup(null);

    await expect(
      service.accept('r-1', { attachToOrderId: 'order-1' }, NOW),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH' },
    });
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['name', { first_name: 'Petra' }],
    ['e-mail', { email: 'MAX@example.at' }],
  ])('needs no confirmation when the %s matches', async (_label, match) => {
    const { service, tx } = setup(null);
    tx.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      order_number: 'WO-1',
      notes: null,
      scheduled_start_at: null,
      callback_phone: null,
      customer: { ...CUSTOMER, ...match },
    });

    await service.accept('r-1', { attachToOrderId: 'order-1' }, NOW);

    expect(attachData(tx).data.notes).toContain('Online-Buchungsanfrage');
  });
});

describe('OnlineBookingDecisionService.accept save number permission (AUT-3778)', () => {
  it('answers 403 without customer.update and writes neither customer nor order', async () => {
    const { service, tx } = setup(null, ['online_booking.request.decide']);
    const customer = { findFirst: vi.fn(), updateMany: vi.fn() };
    customer.findFirst.mockResolvedValue({ ...CUSTOMER, block_level: 'NONE' });
    const create = vi.fn();
    Object.assign(tx, {
      customer,
      vehicle: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'veh-1', customer_id: CUSTOMER.id }),
      },
      workshopOrder: { ...tx.workshopOrder, create },
    });

    await expect(
      service.accept(
        'r-1',
        {
          customerId: CUSTOMER.id,
          vehicleId: 'veh-1',
          savePhoneToCustomer: true,
        },
        NOW,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(customer.updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('OnlineBookingDecisionService and a stored further number (AUT-4905)', () => {
  const WORK_HOLDER = {
    ...CUSTOMER,
    phone_kind: null,
    phone_note: null,
    further_phones: [{ phone: '0699 11122233', kind: 'WORK', note: null }],
    default_bill_to_customer_id: null,
    block_level: 'NONE',
  };

  function setupAccept(holder: typeof WORK_HOLDER) {
    const { service, tx } = setup(null, ['customer.update']);
    const customer = {
      findFirst: vi.fn().mockResolvedValue(holder),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const createOrder = vi
      .fn()
      .mockResolvedValue({ id: 'order-9', order_number: 'WO-9' });
    Object.assign(service, { createOrder });
    Object.assign(tx, {
      customer,
      vehicle: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'veh-1', customer_id: CUSTOMER.id }),
      },
      vehicleParty: { findMany: vi.fn().mockResolvedValue([]) },
      workshopAppointmentType: {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          name: 'Service',
          seed_key: null,
          default_duration_minutes: 60,
        }),
      },
      workshopTask: { create: vi.fn() },
    });
    const accept = () =>
      service.accept(
        'r-1',
        {
          customerId: CUSTOMER.id,
          vehicleId: 'veh-1',
          savePhoneToCustomer: true,
        },
        NOW,
      );
    const callbackPhone = () =>
      (createOrder.mock.calls[0] as [unknown, string, string, object])[3];
    return { accept, callbackPhone, customer };
  }

  it('accept calls back on the stored number and leaves the customer alone', async () => {
    const { accept, callbackPhone, customer } = setupAccept(WORK_HOLDER);

    await accept();

    expect(callbackPhone()).toMatchObject({ callbackPhone: PHONE });
    expect(customer.updateMany).not.toHaveBeenCalled();
  });

  it('accept saves an unknown number as preferred and keeps the further ones', async () => {
    const office = { phone: '0316 555123', kind: 'WORK', note: null };
    const { accept, customer } = setupAccept({
      ...WORK_HOLDER,
      further_phones: [office],
    });

    await accept();

    expect(customer.updateMany).toHaveBeenCalledWith({
      where: { id: CUSTOMER.id, tenant_id: 't-1' },
      data: expect.objectContaining({
        phone: PHONE,
        further_phones: [office],
        further_phone_digits: ' 0316555123 ',
      }),
    });
  });

  it('attach fills the callback number and names no other requester', async () => {
    const { service, tx } = setup(null);
    tx.workshopBookingRequest.findFirstOrThrow.mockResolvedValue({
      ...HELD,
      customer_name: 'Max Mustermann',
    });
    tx.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      order_number: 'WO-1',
      notes: null,
      scheduled_start_at: null,
      callback_phone: null,
      customer: WORK_HOLDER,
    });

    await service.accept('r-1', { attachToOrderId: 'order-1' }, NOW);

    expect(attachData(tx).data).toEqual({
      notes: 'Online-Buchungsanfrage: Service: Wann fertig?',
      callback_phone: PHONE,
    });
  });
});
