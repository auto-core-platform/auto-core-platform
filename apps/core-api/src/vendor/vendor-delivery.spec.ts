import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Vendor } from '@prisma/client';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import { findVendorConflicts } from './vendor-concurrency.js';
import { returnAddressLines, toDeliveryColumns } from './vendor-delivery.js';

async function errorsFor(payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(UpdateVendorDto, payload));
  return errors.map((error) => error.property);
}

describe('supplier delivery data (AUT-3723)', () => {
  it('leaves fields that were not sent untouched', () => {
    expect(toDeliveryColumns({})).toEqual({
      delivery_lead_days: undefined,
      order_cutoff_time: undefined,
      order_portal_url: undefined,
      extra_addresses: undefined,
    });
  });

  it('clears blank values and drops addresses without any text', () => {
    expect(
      toDeliveryColumns({
        deliveryLeadDays: null,
        orderCutoffTime: '',
        orderPortalUrl: ' ',
        extraAddresses: [
          { kind: 'RETURN', street: ' Ring 1 ', country: 'at' },
          { kind: 'PICKUP', street: '  ' },
        ],
      }),
    ).toEqual({
      delivery_lead_days: null,
      order_cutoff_time: null,
      order_portal_url: null,
      extra_addresses: [
        {
          kind: 'RETURN',
          label: null,
          street: 'Ring 1',
          zip: null,
          city: null,
          country: 'AT',
        },
      ],
    });
  });

  it('writes only the return addresses as lines', () => {
    expect(
      returnAddressLines([
        { kind: 'PICKUP', street: 'Yard 2' },
        {
          kind: 'RETURN',
          label: 'Returns',
          street: 'Dock 3',
          zip: '4020',
          city: 'Linz',
        },
      ]),
    ).toEqual(['Returns, Dock 3, 4020 Linz']);
    expect(returnAddressLines(undefined)).toEqual([]);
  });

  it('accepts empty and valid values', async () => {
    expect(await errorsFor({})).toEqual([]);
    expect(
      await errorsFor({
        deliveryLeadDays: null,
        orderCutoffTime: '',
        orderPortalUrl: '',
        extraAddresses: [],
      }),
    ).toEqual([]);
    expect(
      await errorsFor({
        deliveryLeadDays: 2,
        orderCutoffTime: '23:59',
        orderPortalUrl: 'https://portal.example',
        extraAddresses: [{ kind: 'PICKUP' }],
      }),
    ).toEqual([]);
  });

  it('refuses out-of-range values, non-web links and unknown address kinds', async () => {
    expect(
      await errorsFor({
        deliveryLeadDays: 31,
        orderCutoffTime: '24:00',
        orderPortalUrl: 'javascript:alert(1)',
        extraAddresses: [{ kind: 'BRANCH' }],
      }),
    ).toEqual([
      'deliveryLeadDays',
      'orderCutoffTime',
      'orderPortalUrl',
      'extraAddresses',
    ]);
  });

  it('WHEN lead time or addresses changed meanwhile THEN they are conflicts', () => {
    const stored = {
      delivery_lead_days: 3,
      extra_addresses: [{ kind: 'RETURN', street: 'New' }],
    } as unknown as Vendor;

    expect(
      findVendorConflicts(
        stored,
        { deliveryLeadDays: 1, extraAddresses: [] },
        {
          deliveryLeadDays: null,
          extraAddresses: [{ kind: 'RETURN', street: 'Old' }],
        },
      ),
    ).toEqual(['deliveryLeadDays', 'extraAddresses']);
    expect(
      findVendorConflicts(
        stored,
        { deliveryLeadDays: 1 },
        { deliveryLeadDays: 3 },
      ),
    ).toEqual([]);
  });
});
