import { describe, expect, it, vi } from 'vitest';
import {
  batchMatchStatuses,
  findCustomerMatch,
  toMatchResponse,
} from './online-booking-match.js';

const row = {
  id: 'c-1',
  first_name: 'Karin',
  last_name: 'Leitner',
  email: null,
  phone: null,
  block_level: 'NONE',
};

describe('toMatchResponse company name (AUT-3687)', () => {
  it('names the company of a business customer with a contact person', () => {
    const company = {
      ...row,
      type: 'COMPANY',
      company_name: 'Leitner Bau GmbH',
    };

    const response = toMatchResponse(company, [company], null);

    expect(response.customer).toMatchObject({
      firstName: 'Karin',
      lastName: 'Leitner',
      companyName: 'Leitner Bau GmbH',
    });
    expect(response.candidates[0].companyName).toBe('Leitner Bau GmbH');
  });

  it('sends no company name for a private customer', () => {
    const person = { ...row, type: 'PRIVATE', company_name: 'Old entry' };

    expect(toMatchResponse(person, [], null).customer?.companyName).toBeNull();
  });
});

describe('plate holder and name variants (AUT-3780)', () => {
  const person = (
    id: string,
    first_name: string,
    last_name: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    first_name,
    last_name,
    company_name: null,
    email: null,
    phone: null,
    phone_digits: null,
    further_phone_digits: null,
    block_level: 'NONE',
    vehicles: [] as Array<{ plate_normalized: string }>,
    ...extra,
  });
  const own = { vehicles: [{ plate_normalized: 'W12345AB' }] };
  const max = person('c-max', 'Max', 'Mustermann', own);
  const huber = person('c-huber', '', '', {
    ...own,
    type: 'COMPANY',
    company_name: 'Elektro Huber GmbH',
  });
  const request = (customer_name: string) => ({
    email_normalized: 'new@example.com',
    customer_name,
    phone: null,
    plate_normalized: 'W12345AB',
  });
  /** First call: e-mail holders, later calls: name lookup and suggestions. */
  const client = (suggested: unknown[], emailHolders: unknown[] = []) => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(emailHolders)
      .mockResolvedValue(suggested);
    return {
      findMany,
      db: {
        auditLog: { findMany: vi.fn().mockResolvedValue([]) },
        customer: { findMany },
        vehicle: { findMany: vi.fn().mockResolvedValue([]) },
      } as never,
    };
  };

  it.each([
    ['Mustermann Max', max],
    ['Max Musterman', max],
    ['Herr Max Mustermann', max],
    ['Elektro Huber GmbH', huber],
  ])('offers the right customer for "%s", never as exact', async (name, c) => {
    const result = await findCustomerMatch(
      client([c]).db,
      't-1',
      request(name),
    );

    expect(result.exact).toBeNull();
    expect(result.candidates.map((row) => row.id)).toEqual([c.id]);
  });

  it('finds the same name without the plate and drops look-alikes, holders first', async () => {
    const rows = [
      person('c-same', 'Max', 'Mustermann'),
      person('c-like', 'Maximilian', 'Mustermann'),
      person('c-holder', 'Eva', 'Beispiel', own),
    ];

    const result = await findCustomerMatch(
      client(rows).db,
      't-1',
      request('Mustermann Max'),
    );

    expect(result.candidates.map((row) => row.id)).toEqual([
      'c-holder',
      'c-same',
    ]);
  });

  it('reads name matches only by the ids of the capped lookup', async () => {
    const { db, findMany } = client([]);
    findMany
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'c-named' }])
      .mockResolvedValue([]);

    await findCustomerMatch(db, 't-1', request('E'));

    expect(findMany.mock.calls[1][0]).toMatchObject({ take: 50 });
    expect(JSON.stringify(findMany.mock.calls[1][0])).not.toContain('contains');
    expect(findMany.mock.calls[2][0].where.OR).toEqual([
      expect.objectContaining({ vehicles: expect.anything() }),
      { id: { in: ['c-named'] } },
    ]);
  });

  it('never drops a plate holder or a phone match for name matches', async () => {
    const named = Array.from({ length: 12 }, (_, i) =>
      person(`c-name-${i}`, 'Max', 'Mustermann'),
    );
    const byPhone = person('c-phone', 'Eva', 'Beispiel', {
      phone_digits: '06641234567',
    });
    const holder = person('c-holder', 'Ida', 'Halter', own);

    const result = await findCustomerMatch(
      client([...named, byPhone, holder]).db,
      't-1',
      { ...request('Max Mustermann'), phone: '0664 1234567' },
    );

    expect(result.candidates).toHaveLength(10);
    expect(result.candidates.slice(0, 2).map((row) => row.id)).toEqual([
      'c-holder',
      'c-phone',
    ]);
  });

  it('suggests a customer by a further number, but not by a part of it (AUT-4905)', async () => {
    const byWork = person('c-work', 'Eva', 'Beispiel', {
      phone_digits: '06641234567',
      further_phone_digits: ' 0316555123 ',
    });
    const ask = async (phone: string) => {
      const [status] = await batchMatchStatuses(
        {
          auditLog: { findMany: vi.fn().mockResolvedValue([]) },
          customer: { findMany: vi.fn().mockResolvedValue([byWork]) },
          vehicle: { findMany: vi.fn().mockResolvedValue([]) },
        } as never,
        't-1',
        [{ ...request('Somebody Else'), phone }],
      );
      return status.customerStatus;
    };

    expect(await ask('+43 316 555123')).toBe('CANDIDATES');
    expect(await ask('0316 5551')).toBe('NEW');
  });

  it('keeps the exact e-mail match and also lists another holder of the plate', async () => {
    const exact = person('c-exact', 'Eva', 'Beispiel');

    const result = await findCustomerMatch(
      client([max], [exact]).db,
      't-1',
      request('Eva Beispiel'),
    );

    expect(result.exact?.id).toBe('c-exact');
    expect(result.candidates.map((row) => row.id)).toEqual(['c-max']);
  });

  it('queries only inside the tenant', async () => {
    const { db, findMany } = client([]);

    await findCustomerMatch(db, 't-1', request('Max Mustermann'));

    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't-1',
          OR: expect.arrayContaining([
            {
              vehicles: {
                some: { tenant_id: 't-1', plate_normalized: 'W12345AB' },
              },
            },
          ]),
        }),
      }),
    );
  });

  it('marks the list entry as candidate and names the holder of the plate', async () => {
    const db = {
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
      customer: { findMany: vi.fn().mockResolvedValue([max]) },
      vehicle: {
        findMany: vi.fn().mockResolvedValue([
          {
            customer_id: 'c-max',
            plate_normalized: 'W12345AB',
            customer: max,
          },
        ]),
      },
    } as never;

    const [status] = await batchMatchStatuses(db, 't-1', [
      request('Jemand Anders'),
    ]);

    expect(status).toEqual({
      customerStatus: 'CANDIDATES',
      vehicleStatus: 'OTHER_OWNER',
      plateHolderName: 'Max Mustermann',
    });
  });

  it('names the holder at the vehicle, a company by its company name', () => {
    const vehicle = {
      id: 'v-1',
      plate: 'W-12345AB',
      make: 'VW',
      model: 'Golf',
      customer_id: 'c-huber',
      customer: huber,
    };

    expect(toMatchResponse(null, [], vehicle).vehicle?.ownerName).toBe(
      'Elektro Huber GmbH',
    );
    expect(
      toMatchResponse(null, [], { ...vehicle, customer: null }).vehicle
        ?.ownerName,
    ).toBeNull();
  });
});
