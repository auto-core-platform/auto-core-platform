import { LoanerBookingStatus } from '@prisma/client';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';
import { mapLoanerBooking } from './loaner.mapper.js';

const NOW = new Date('2030-01-10T12:00:00.000Z');

function bookingRow(): any {
  return {
    id: 'booking-1',
    loaner_vehicle_id: 'lv-1',
    workshop_order_id: null,
    customer_id: 'cust-1',
    planned_from: new Date('2030-01-01T08:00:00.000Z'),
    planned_to: new Date('2030-01-04T08:00:00.000Z'),
    status: LoanerBookingStatus.HANDED_OVER,
    handed_over_at: null,
    returned_at: null,
    odometer_out: null,
    odometer_in: null,
    fuel_out: null,
    fuel_in: null,
    damage_notes_out: null,
    damage_notes_in: null,
    driver_licence_checked: false,
    licence_checked_by_id: null,
    notes: null,
    createdAt: NOW,
    updatedAt: NOW,
    customer: {
      id: 'cust-1',
      first_name: 'Pilot',
      last_name: 'Customer',
      company_name: null,
      phone: '+43 664 0000000',
      address_street: 'Teststrasse 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    },
  };
}

const PII_FIELDS = [
  'phone',
  'addressStreet',
  'addressZip',
  'addressCity',
  'addressCountry',
] as const;

function expectNoCustomerContact(customer: object | undefined) {
  expect(customer).toBeDefined();
  for (const field of PII_FIELDS) {
    expect(Object.hasOwn(customer as object, field)).toBe(false);
  }
  expect(JSON.stringify(customer)).not.toContain('+43 664');
  expect(JSON.stringify(customer)).not.toContain('Teststrasse');
}

function build(role: string, resolver?: PermissionResolver) {
  const prisma = {
    loanerBooking: {
      findMany: jest.fn().mockResolvedValue([bookingRow()]),
      findFirst: jest.fn().mockResolvedValue(bookingRow()),
    },
  };
  return new LoanerVehiclesService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: jest
        .fn()
        .mockReturnValue({ userId: 'u1', tenantId: 't1', role }),
    } as never,
    { getSiteId: jest.fn().mockResolvedValue('s1') } as never,
    { assertReadAccess: jest.fn() } as never,
    resolver,
  );
}

describe('loaner booking customer contact needs customer.read (AUT-2493)', () => {
  it('mapper keeps phone and address for readers and omits them (not null) otherwise', () => {
    expect(mapLoanerBooking(bookingRow(), true).customer).toMatchObject({
      phone: '+43 664 0000000',
      addressStreet: 'Teststrasse 1',
      addressCity: 'Wien',
    });
    const hidden = mapLoanerBooking(bookingRow(), false).customer;
    expectNoCustomerContact(hidden);
    expect(hidden).toMatchObject({
      id: 'cust-1',
      firstName: 'Pilot',
      lastName: 'Customer',
    });
  });

  it('list, overdue, not-picked-up and detail hide phone and address from TECH', async () => {
    const service = build('TECH');
    expectNoCustomerContact((await service.listBookings()).data[0].customer);
    expectNoCustomerContact(
      (await service.listOverdue(NOW.toISOString())).data[0].customer,
    );
    expectNoCustomerContact(
      (await service.listNotPickedUp(NOW.toISOString())).data[0].customer,
    );
    expectNoCustomerContact((await service.getBooking('booking-1')).customer);
  });

  it('list, overdue, not-picked-up and detail keep phone and address for SALES', async () => {
    const service = build('SALES');
    const expected = {
      phone: '+43 664 0000000',
      addressStreet: 'Teststrasse 1',
    };
    expect((await service.listBookings()).data[0].customer).toMatchObject(
      expected,
    );
    expect(
      (await service.listOverdue(NOW.toISOString())).data[0].customer,
    ).toMatchObject(expected);
    expect(
      (await service.listNotPickedUp(NOW.toISOString())).data[0].customer,
    ).toMatchObject(expected);
    expect((await service.getBooking('booking-1')).customer).toMatchObject(
      expected,
    );
  });

  it('hides phone and address from a custom role without customer.read', async () => {
    const resolver = {
      resolve: jest.fn().mockResolvedValue({
        role: null,
        permissions: new Set(['loaner.booking.read']),
      }),
    } as unknown as PermissionResolver;
    const service = build('CUSTOM', resolver);
    expectNoCustomerContact((await service.getBooking('booking-1')).customer);
  });
});
