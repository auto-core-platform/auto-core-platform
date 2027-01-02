import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  exactNameWhere,
  queryPickerCustomers,
  type PickerSearchInput,
} from './customer-picker-search.js';

const row = (id: string, last_name: string, plates: string[] = []) => ({
  id,
  first_name: 'Max',
  last_name,
  company_name: null,
  vehicles: plates.map((plate) => ({ plate })),
});

const input: PickerSearchInput = {
  tenantId: 't1',
  search: 'Huber',
  where: { tenant_id: 't1' },
  filters: {},
  orderBy: [{ last_name: 'asc' }, { id: 'asc' }],
  skip: 0,
  take: 3,
};

function prismaWith(total: number, ...pages: unknown[][]) {
  const findMany = vi.fn();
  pages.forEach((page) => findMany.mockResolvedValueOnce(page));
  findMany.mockResolvedValue([]);
  const count = vi.fn().mockResolvedValue(total);
  return {
    findMany,
    prisma: { customer: { findMany, count } } as unknown as PrismaService,
  };
}

describe('customer picker search', () => {
  it('puts exact name matches before the other hits and returns their plates', async () => {
    const { prisma, findMany } = prismaWith(
      12,
      [{ id: 'exact' }],
      [row('exact', 'Huber', ['W-1AB'])],
      [row('a', 'Aichhuber'), row('b', 'Huberman')],
    );

    const result = await queryPickerCustomers(prisma, input);

    expect(result.data.map(({ id }) => id)).toEqual(['exact', 'a', 'b']);
    expect(result.data[0]).toMatchObject({ vehicle_plates: ['W-1AB'] });
    expect(result.data[0]).not.toHaveProperty('vehicles');
    expect(result).toMatchObject({ total: 12, similar: false });
    expect(findMany.mock.calls[2][0]).toMatchObject({
      where: {
        tenant_id: 't1',
        AND: [input.where, { id: { notIn: ['exact'] } }],
      },
      skip: 0,
      take: 2,
    });
  });

  it('suggests similar names when nothing matches', async () => {
    const { prisma } = prismaWith(0, [row('h', 'Huber'), row('m', 'Maier')]);

    const result = await queryPickerCustomers(prisma, {
      ...input,
      search: 'Hubber',
    });

    expect(result.data.map(({ id }) => id)).toEqual(['h']);
    expect(result).toMatchObject({ total: 1, similar: true });
  });

  it('returns an empty list when nothing is similar either', async () => {
    const { prisma } = prismaWith(0);

    await expect(
      queryPickerCustomers(prisma, { ...input, search: 'Zzyzx' }),
    ).resolves.toEqual({ data: [], total: 0, similar: false });
  });

  it('matches an exact company, last name or full name in either order, with wildcards escaped', () => {
    const equals = (value: string) => ({ equals: value, mode: 'insensitive' });
    const word = (value: string) => ({
      OR: [{ first_name: equals(value) }, { last_name: equals(value) }],
    });

    expect(exactNameWhere(' Max Huber ')).toEqual({
      OR: [
        { company_name: equals('Max Huber') },
        { last_name: equals('Max Huber') },
        { AND: [word('Max'), word('Huber')] },
      ],
    });
    expect(exactNameWhere('50%').OR?.[0]).toEqual({
      company_name: equals('50\\%'),
    });
  });
});
