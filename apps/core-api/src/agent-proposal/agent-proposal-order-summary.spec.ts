import { describe, expect, it } from 'vitest';
import {
  CustomerType,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  formatCustomerName,
  toWorkshopOrderSummary,
} from './agent-proposal-order-summary.js';

const privateCustomer = {
  type: CustomerType.PRIVATE,
  company_name: null,
  first_name: 'Ada',
  last_name: 'Lovelace',
};

const baseOrder = {
  id: 'wo-1',
  order_number: ' WO-2026-0001 ',
  customer_id: 'cu-1',
  vehicle_id: 've-1',
  site_id: 'site-1',
  status: WorkshopOrderStatus.IN_PROGRESS,
  site: { name: 'Wien' },
  customer: privateCustomer,
  vehicle: { plate: ' W 123 ', year: 2019, make: 'Audi', model: 'A4' },
};

describe('toWorkshopOrderSummary', () => {
  it('maps the order with trimmed display fields', () => {
    expect(toWorkshopOrderSummary(baseOrder, 'site-1')).toEqual({
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      customer_id: 'cu-1',
      customer_name: 'Ada Lovelace',
      vehicle_id: 've-1',
      vehicle_registration: 'W 123',
      vehicle_description: '2019 Audi A4',
      site_name: 'Wien',
      site_id: 'site-1',
      in_active_site: true,
      is_locked: false,
    });
  });

  it.each<[WorkshopOrderStatus, WorkshopOrderPurpose | null, boolean]>([
    [WorkshopOrderStatus.INVOICED, null, true],
    [WorkshopOrderStatus.CANCELLED, null, true],
    [WorkshopOrderStatus.COMPLETED, WorkshopOrderPurpose.STOCK_PREP, true],
    [
      WorkshopOrderStatus.COMPLETED,
      WorkshopOrderPurpose.CUSTOMER_REPAIR,
      false,
    ],
    [WorkshopOrderStatus.IN_PROGRESS, WorkshopOrderPurpose.STOCK_PREP, false],
  ])(
    'AUT-2323: status %s / purpose %s -> is_locked %s',
    (status, purpose, locked) => {
      expect(
        toWorkshopOrderSummary({ ...baseOrder, status, purpose }, 'site-1')
          .is_locked,
      ).toBe(locked);
    },
  );

  it('AUT-2221: flags an order of another site with its site name', () => {
    const summary = toWorkshopOrderSummary(
      { ...baseOrder, site_id: 'site-2', site: { name: 'Graz' } },
      'site-1',
    );
    expect(summary.site_name).toBe('Graz');
    expect(summary.in_active_site).toBe(false);
  });

  it('AUT-1882: omits an unknown year (0) from the vehicle description', () => {
    const summary = toWorkshopOrderSummary(
      {
        ...baseOrder,
        vehicle: { plate: null, year: 0, make: '', model: '' },
      },
      'site-1',
    );
    expect(summary.vehicle_description).toBeNull();
  });

  it('returns null for blank or missing order and plate values', () => {
    const summary = toWorkshopOrderSummary(
      {
        ...baseOrder,
        order_number: '   ',
        customer: null,
        vehicle: { plate: null, year: 2019, make: ' ', model: '' },
      },
      'site-1',
    );

    expect(summary).toEqual({
      id: 'wo-1',
      order_number: null,
      customer_id: null,
      customer_name: null,
      vehicle_id: 've-1',
      vehicle_registration: null,
      vehicle_description: '2019',
      site_name: 'Wien',
      site_id: 'site-1',
      in_active_site: true,
      is_locked: false,
    });
  });
});

describe('formatCustomerName', () => {
  it('uses the company name for company customers', () => {
    expect(
      formatCustomerName({
        type: CustomerType.COMPANY,
        company_name: '  ACME GmbH ',
        first_name: 'Ada',
        last_name: 'Lovelace',
      }),
    ).toBe('ACME GmbH');
  });

  it('falls back to the person name when a company has no name', () => {
    expect(
      formatCustomerName({
        type: CustomerType.COMPANY,
        company_name: '   ',
        first_name: 'Ada',
        last_name: 'Lovelace',
      }),
    ).toBe('Ada Lovelace');
  });

  it('trims the person name and returns null for a missing customer', () => {
    expect(formatCustomerName({ ...privateCustomer, last_name: '' })).toBe(
      'Ada',
    );
    expect(formatCustomerName(null)).toBeNull();
  });
});
