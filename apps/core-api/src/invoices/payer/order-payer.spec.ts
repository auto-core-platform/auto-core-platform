import { describe, expect, it, vi } from 'vitest';
import { resolveOrderPayer } from './order-payer.js';
import { collectPayerMissingFields } from '../../workshop/workshop-payer-proposal.js';

const TODAY = '2030-06-15';
const DRIVER = 'driver';
const DEFAULT_PAYER = 'default-payer';

function party(
  role: 'BILL_TO' | 'LEASING',
  customerId: string,
  validTo: string | null = null,
) {
  return {
    id: `${role}-${customerId}`,
    role,
    customer_id: customerId,
    valid_from: null,
    valid_to: validTo ? new Date(`${validTo}T00:00:00Z`) : null,
  };
}

function db(parties: unknown[], billTo: unknown = null) {
  return {
    vehicleParty: {
      findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(parties),
    },
    customer: {
      findFirst: vi.fn<() => Promise<unknown>>().mockResolvedValue(billTo),
    },
  };
}

const resolve = (
  client: ReturnType<typeof db>,
  input: { billToCustomerId?: string | null } = {},
  defaultPayer: string | null = DEFAULT_PAYER,
) =>
  resolveOrderPayer(
    client as never,
    'tenant-1',
    { vehicleId: 'vehicle-1', ...input },
    { id: DRIVER, default_bill_to_customer_id: defaultPayer },
    TODAY,
  );

describe('resolveOrderPayer (AUT-4623)', () => {
  it('takes the chosen payer over the car and the customer', async () => {
    const client = db([party('LEASING', 'lease')], { id: 'chosen' });

    await expect(
      resolve(client, { billToCustomerId: 'chosen' }),
    ).resolves.toEqual({ billToCustomerId: 'chosen', source: 'EXPLICIT' });
    await expect(resolve(client, { billToCustomerId: null })).resolves.toEqual({
      billToCustomerId: null,
      source: 'EXPLICIT',
    });
    expect(client.vehicleParty.findMany).not.toHaveBeenCalled();
  });

  it('rejects a chosen payer of another tenant', async () => {
    await expect(
      resolve(db([]), { billToCustomerId: 'foreign' }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_BILL_TO_NOT_FOUND' },
    });
  });

  it('takes the car before the customer default, BILL_TO before LEASING', async () => {
    await expect(
      resolve(db([party('LEASING', 'lease'), party('BILL_TO', 'fleet')])),
    ).resolves.toEqual({ billToCustomerId: 'fleet', source: 'VEHICLE' });
  });

  it('bills no separate payer when the car names the ordering customer', async () => {
    await expect(resolve(db([party('BILL_TO', DRIVER)]))).resolves.toEqual({
      billToCustomerId: null,
      source: 'VEHICLE',
    });
  });

  it('skips a payer whose contract has ended', async () => {
    await expect(
      resolve(db([party('LEASING', 'lease', '2030-06-14')])),
    ).resolves.toEqual({
      billToCustomerId: DEFAULT_PAYER,
      source: 'CUSTOMER_DEFAULT',
    });
    await expect(resolve(db([]), {}, null)).resolves.toEqual({
      billToCustomerId: null,
      source: 'CUSTOMER',
    });
  });

  it('has no payer for an order without a customer', async () => {
    await expect(
      resolveOrderPayer(
        db([]) as never,
        'tenant-1',
        { vehicleId: 'vehicle-1' },
        null,
        TODAY,
      ),
    ).resolves.toEqual({ billToCustomerId: null, source: 'CUSTOMER' });
  });
});

describe('collectPayerMissingFields (AUT-4623)', () => {
  const complete = {
    type: 'COMPANY' as const,
    address_street: 'Ring 1',
    address_zip: '1010',
    address_city: 'Wien',
    vat_id: 'ATU00000000',
  };

  it('names the missing address and UID of a company only', () => {
    expect(collectPayerMissingFields(complete)).toEqual([]);
    expect(
      collectPayerMissingFields({
        ...complete,
        address_zip: ' ',
        vat_id: null,
      }),
    ).toEqual(['address', 'vat_id']);
    expect(
      collectPayerMissingFields({
        ...complete,
        type: 'PRIVATE',
        vat_id: null,
      }),
    ).toEqual([]);
  });
});
