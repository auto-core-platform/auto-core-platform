import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  assertNotWalkInCustomer,
  findOrCreateWalkInCustomer,
} from './walk-in-customer.js';

function fakePrisma(found: unknown[], createError?: Error) {
  const findFirst = jest.fn(async () => found.shift() ?? null);
  const create = jest.fn(async () => {
    if (createError) throw createError;
    return { id: 'new' };
  });
  return {
    create,
    client: {
      customer: { findFirst, create },
    } as unknown as PrismaService,
  };
}

describe('walk-in customer (AUT-3368)', () => {
  it('returns the stored record without creating a second one', async () => {
    const { client, create } = fakePrisma([{ id: 'stored' }]);

    await expect(findOrCreateWalkInCustomer(client, 't')).resolves.toEqual({
      id: 'stored',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('returns the record another request created at the same moment', async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002',
      clientVersion: 'x',
    });
    const { client } = fakePrisma([null, { id: 'raced' }], duplicate);

    await expect(findOrCreateWalkInCustomer(client, 't')).resolves.toEqual({
      id: 'raced',
    });
  });

  it('passes on any other error', async () => {
    const { client } = fakePrisma([], new Error('down'));

    await expect(findOrCreateWalkInCustomer(client, 't')).rejects.toThrow(
      'down',
    );
  });

  it('refuses changes to the system record only', () => {
    expect(() => assertNotWalkInCustomer({ is_walk_in: true })).toThrow();
    expect(() => assertNotWalkInCustomer({ is_walk_in: false })).not.toThrow();
  });
});
