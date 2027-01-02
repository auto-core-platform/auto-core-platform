import { describe, expect, it, vi } from 'vitest';
import {
  batchMatchStatuses,
  findCustomerMatch,
} from '../online-booking/online-booking-match.js';
import { isHolderName, pickEmailHolder } from './customer-shared-email.js';

const holder = (id: string, first_name: string) => ({
  id,
  first_name,
  last_name: 'Mayr',
  company_name: null,
  email: 'familie@example.at',
  phone: null,
  phone_digits: null,
  further_phone_digits: null,
  block_level: 'NONE',
  vehicles: [],
});
const anna = holder('c-anna', 'Anna');
const bernd = holder('c-bernd', 'Bernd');

const request = (customer_name: string) => ({
  email_normalized: 'familie@example.at',
  customer_name,
  phone: null,
  plate_normalized: 'W1',
});

const client = () =>
  ({
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    customer: { findMany: vi.fn().mockResolvedValue([anna, bernd]) },
    vehicle: { findMany: vi.fn().mockResolvedValue([]) },
  }) as never;

describe('shared customer e-mail (AUT-4311)', () => {
  it('matches "first last", "last first" and the company name', () => {
    expect(isHolderName(' anna  MAYR ', anna)).toBe(true);
    expect(isHolderName('Mayr Anna', anna)).toBe(true);
    expect(
      isHolderName('Mayr GmbH', { ...anna, company_name: 'Mayr GmbH' }),
    ).toBe(true);
    expect(isHolderName('Bernd Mayr', anna)).toBe(false);
  });

  it('picks the only holder, the unique name, and otherwise nobody', () => {
    expect(pickEmailHolder([anna], 'Somebody Else')).toBe(anna);
    expect(pickEmailHolder([anna, bernd], 'Bernd Mayr')).toBe(bernd);
    expect(pickEmailHolder([anna, bernd], 'Carla Mayr')).toBeNull();
    expect(
      pickEmailHolder([anna, { ...anna, id: 'c-2' }], 'Anna Mayr'),
    ).toBeNull();
  });

  it('online booking takes the holder with the requester’s name', async () => {
    const result = await findCustomerMatch(
      client(),
      't-1',
      request('Bernd Mayr'),
    );

    expect(result.exact?.id).toBe('c-bernd');
  });

  it('online booking offers all holders when the name picks none', async () => {
    const result = await findCustomerMatch(
      client(),
      't-1',
      request('Carla Mayr'),
    );

    expect(result.exact).toBeNull();
    expect(result.candidates.map((c) => c.id)).toEqual(['c-anna', 'c-bernd']);
  });

  it('the request list shows the same statuses', async () => {
    const statuses = await batchMatchStatuses(client(), 't-1', [
      request('Anna Mayr'),
      request('Carla Mayr'),
    ]);

    expect(statuses.map((s) => s.customerStatus)).toEqual([
      'MATCHED',
      'CANDIDATES',
    ]);
  });
});
