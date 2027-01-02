import { describe, expect, it, vi } from 'vitest';
import {
  isSameRequesterName,
  findRequesterNameIds,
  NAME_LOOKUP_LIMIT,
  requesterNameWhere,
} from './online-booking-name-match.js';

const max = { first_name: 'Max', last_name: 'Mustermann', company_name: null };

describe('requester name comparison (AUT-3780)', () => {
  it.each([
    'Max Mustermann',
    'Mustermann Max',
    'Mustermann, Max',
    'Herr Max Mustermann',
    'Dipl.-Ing. MAX MUSTERMANN',
  ])('takes "%s" as the same person', (name) => {
    expect(isSameRequesterName(name, max)).toBe(true);
  });

  it('ignores the umlaut spelling', () => {
    const karin = { first_name: 'Karin', last_name: 'Größmann' };

    expect(isSameRequesterName('Karin Groessmann', karin)).toBe(true);
  });

  it('compares a company by its company name', () => {
    const company = {
      first_name: '',
      last_name: '',
      company_name: 'Elektro Huber GmbH',
    };

    expect(isSameRequesterName('Firma elektro huber gmbh', company)).toBe(true);
    expect(isSameRequesterName('Elektro Maier GmbH', company)).toBe(false);
  });

  it('keeps different people apart', () => {
    expect(isSameRequesterName('Maxi Mustermann', max)).toBe(false);
    expect(isSameRequesterName('Max', max)).toBe(false);
    expect(isSameRequesterName('  ', max)).toBe(false);
  });
});

describe('requester name lookup (AUT-3780)', () => {
  it('prefilters a longer name on every folded word', () => {
    expect(requesterNameWhere('Frau Größmann, Karin')).toEqual({
      AND: [
        { search_key: { contains: 'grossmann' } },
        { search_key: { contains: 'karin' } },
      ],
    });
  });

  it.each([
    ['a one-letter name', 'E', 'e'],
    ['a short one-word name', 'Max', 'max'],
    ['a one-word name', 'Mustermann', 'mustermann'],
    ['only short words', 'Li Wu', 'wu li'],
  ])('compares %s by equality, never by "contains"', (_case, name, key) => {
    const where = requesterNameWhere(name);

    expect(where).toEqual({ search_key: { in: expect.any(Array) } });
    expect((where?.search_key as { in: string[] }).in).toEqual(
      expect.arrayContaining([key, ` ${key}`, `  ${key}`, `${key} `]),
    );
  });

  it('runs one capped, tenant-scoped query per distinct name', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'c-1' }]);

    const ids = await findRequesterNameIds(
      { customer: { findMany } } as never,
      't-1',
      ['Max Mustermann', 'Mustermann Max', 'Eva Beispiel', ' - '],
    );

    expect(ids).toEqual(['c-1']);
    expect(findMany).toHaveBeenCalledTimes(2);
    for (const [args] of findMany.mock.calls) {
      expect(args.take).toBe(NAME_LOOKUP_LIMIT);
      expect(args.where.tenant_id).toBe('t-1');
    }
  });
});
