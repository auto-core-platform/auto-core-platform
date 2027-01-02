import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { LoanerBookingStatus } from '@prisma/client';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { setLoanerNowForTests } from './loaner-clock.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';
import { mapLoanerBooking, mapLoanerVehicle } from './loaner.mapper.js';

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
    driver_licence_checked: true,
    licence_checked_by_id: 'user-9',
    licence_checked_by: { id: 'user-9', name: 'Pruefer' },
    notes: 'interne Notiz',
    contacted_at: NOW,
    contacted_by_name: 'Anna Berger',
    contact_note: 'kommt um 16 Uhr',
    agreed_daily_rate_cents: 3900,
    daily_rate_reason: 'Stammkunde',
    createdAt: NOW,
    updatedAt: NOW,
    customer: {
      id: 'cust-1',
      first_name: 'Pilot',
      last_name: 'Customer',
      company_name: 'Pilot GmbH',
      phone: '+43 664 0000000',
      address_street: 'Teststrasse 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    },
    loaner_vehicle: {
      id: 'lv-1',
      display_name: 'Pool 1',
      site_id: 's1',
      daily_rate_cents: 4900,
      insurance_note: 'Vollkasko',
      vehicle: {
        id: 'v1',
        make: 'VW',
        model: 'Polo',
        year: 2020,
        plate: 'W-L1',
        vin: null,
      },
      site: {
        legal_entity: {
          name: 'Werkstatt GmbH',
          address_street: 'Weg 1',
          address_line2: null,
          address_zip: '1010',
          address_city: 'Wien',
          phone: '+43 1 0000',
          email: 'office@example.test',
          vat_id: 'ATU00000000',
        },
      },
    },
  };
}

/** Every booking key or nested path the ticket requires to be absent without customer.read. */
const HIDDEN_BOOKING_PATHS: ReadonlyArray<readonly string[]> = [
  ['customerId'],
  ['customer'],
  ['notes'],
  ['contact'],
  ['driverLicenceChecked'],
  ['licenceCheckedById'],
  ['licenceCheckedByName'],
  ['dailyRateCents'],
  ['dailyRateReason'],
  ['loanerVehicle', 'dailyRateCents'],
  ['loanerVehicle', 'insuranceNote'],
  ['loanerVehicle', 'legalEntity'],
];

function hasPath(value: unknown, path: readonly string[]): boolean {
  let current = value as Record<string, unknown> | undefined;
  for (const key of path) {
    if (!current || !Object.hasOwn(current, key)) return false;
    current = current[key] as Record<string, unknown> | undefined;
  }
  return true;
}

function expectHidden(booking: object) {
  for (const path of HIDDEN_BOOKING_PATHS) {
    expect({ path: path.join('.'), present: hasPath(booking, path) }).toEqual({
      path: path.join('.'),
      present: false,
    });
  }
  const json = JSON.stringify(booking);
  for (const leaked of [
    '+43 664',
    'Teststrasse',
    'Pilot',
    'interne Notiz',
    'Vollkasko',
    'ATU00000000',
    'office@example.test',
    'cust-1',
  ]) {
    expect(json).not.toContain(leaked);
  }
}

function build(role: string, resolver?: PermissionResolver) {
  const prisma = {
    workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
    loanerBooking: {
      findMany: vi.fn().mockResolvedValue([bookingRow()]),
      findFirst: vi.fn().mockResolvedValue(bookingRow()),
    },
    loanerVehicle: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'lv-1',
          site_id: 's1',
          vehicle_id: 'v1',
          display_name: 'Pool 1',
          status: 'AVAILABLE',
          daily_rate_cents: 4900,
          insurance_note: 'Vollkasko',
          active: true,
          prepare_after_return: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ]),
    },
  };
  return new LoanerVehiclesService(
    prisma as never,
    {
      getTenantId: vi.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: vi
        .fn()
        .mockReturnValue({ userId: 'u1', tenantId: 't1', role }),
    } as never,
    { getSiteId: vi.fn().mockResolvedValue('s1') } as never,
    { assertReadAccess: vi.fn() } as never,
    resolver,
  );
}

const READS: ReadonlyArray<
  readonly [string, (service: LoanerVehiclesService) => Promise<object>]
> = [
  ['list', async (s) => (await s.listBookings()).data[0]],
  ['overdue', async (s) => (await s.listOverdue(NOW.toISOString())).data[0]],
  [
    'not picked up',
    async (s) => (await s.listNotPickedUp(NOW.toISOString())).data[0],
  ],
  ['detail', (s) => s.getBooking('booking-1')],
];

describe('loaner customer and commercial data needs customer.read (AUT-2493)', () => {
  it('mapper keeps every field for readers and omits the keys (not null) otherwise', () => {
    const full = mapLoanerBooking(bookingRow(), true);
    for (const path of HIDDEN_BOOKING_PATHS) {
      expect(hasPath(full, path)).toBe(true);
    }
    expect(full.customer).toMatchObject({
      phone: '+43 664 0000000',
      addressStreet: 'Teststrasse 1',
    });
    const hidden = mapLoanerBooking(bookingRow(), false);
    expectHidden(hidden);
    expect(hidden).toMatchObject({
      id: 'booking-1',
      loanerVehicle: { displayName: 'Pool 1', vehicle: { plate: 'W-L1' } },
    });
  });

  it('drops a call made before the hand-over from the running loan (AUT-3999)', () => {
    const row = bookingRow();
    row.handed_over_at = new Date(NOW.getTime() + 1);
    expect(mapLoanerBooking(row, true).contact).toBeNull();
    row.handed_over_at = NOW;
    expect(mapLoanerBooking(row, true).contact).toEqual({
      at: NOW,
      by: 'Anna Berger',
      note: 'kommt um 16 Uhr',
    });
  });

  it('mapLoanerVehicle omits rate and insurance note without the permission', () => {
    const row = {
      ...bookingRow().loaner_vehicle,
      vehicle_id: 'v1',
      status: 'AVAILABLE',
      active: true,
      prepare_after_return: false,
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(mapLoanerVehicle(row, true)).toMatchObject({
      dailyRateCents: 4900,
      insuranceNote: 'Vollkasko',
    });
    const hidden = mapLoanerVehicle(row, false);
    expect(Object.hasOwn(hidden, 'dailyRateCents')).toBe(false);
    expect(Object.hasOwn(hidden, 'insuranceNote')).toBe(false);
  });

  it.each(READS)(
    '%s hides every customer and commercial field from TECH',
    async (_name, read) => {
      expectHidden(await read(build('TECH')));
    },
  );

  it.each(READS)('%s keeps every field for SALES', async (_name, read) => {
    const booking = await read(build('SALES'));
    for (const path of HIDDEN_BOOKING_PATHS) {
      expect(hasPath(booking, path)).toBe(true);
    }
  });

  it.each(READS)(
    '%s hides the fields from a custom role without customer.read',
    async (_name, read) => {
      const resolver = {
        resolve: vi.fn().mockResolvedValue({
          role: null,
          permissions: new Set(['loaner.booking.read']),
        }),
      } as unknown as PermissionResolver;
      expectHidden(await read(build('CUSTOM', resolver)));
    },
  );

  it('fleet list hides rate and insurance note without customer.read', async () => {
    const hidden = (await build('TECH').listFleet({})).data[0];
    expect(Object.hasOwn(hidden, 'dailyRateCents')).toBe(false);
    expect(Object.hasOwn(hidden, 'insuranceNote')).toBe(false);
    const full = (await build('SALES').listFleet({})).data[0];
    expect(full).toMatchObject({ dailyRateCents: 4900 });
  });

  it('TECH holds no loaner read operation in the role matrix (403)', () => {
    const reads = Object.entries(OPERATION_TABLE).filter(
      ([id, entry]) =>
        /^Loaner(Bookings|Vehicles)Controller\.(list|overdue|notPickedUp|getOne|availability|lastOdometer|damagePhoto|damages)$/.test(
          id,
        ) && 'legacy' in entry,
    );
    expect(reads).toHaveLength(11);
    for (const [id, entry] of reads) {
      expect({
        id,
        tech: 'legacy' in entry && (entry.legacy?.includes('TECH') ?? false),
      }).toEqual({
        id,
        tech: false,
      });
    }
  });
});

describe('setting the agreed loaner rate (AUT-3994)', () => {
  beforeEach(() => setLoanerNowForTests(NOW));
  afterEach(() => setLoanerNowForTests(undefined));

  it('answers 403 to a role without customer.read, on create and on change', async () => {
    const service = build('TECH');
    Object.assign(service, {
      authorization: { assertWriteAccess: vi.fn() },
      findFleetVehicleOrThrow: vi.fn().mockResolvedValue({}),
      assertFleetBookable: vi.fn(),
      assertNotOverdueOnLoan: vi.fn(),
      assertCustomerInTenant: vi.fn(),
      assertUpdatedOrderLink: vi.fn(),
    });
    const later = (hours: number) =>
      new Date(NOW.getTime() + hours * 3_600_000).toISOString();
    await expect(
      service.createBooking({
        loanerVehicleId: 'lv-1',
        customerId: 'cust-1',
        plannedFrom: later(1),
        plannedTo: later(2),
        dailyRateCents: 100,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.updateBooking('booking-1', { dailyRateCents: 100 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
