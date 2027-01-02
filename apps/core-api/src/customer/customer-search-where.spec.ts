import { describe, expect, it } from 'vitest';
import {
  buildCustomerSearchWhere,
  customerPhoneDigitsWhere,
} from './customer-search-where.js';

const vehicleClause = (tenantId: string, or: unknown[]) => ({
  vehicles: { some: { tenant_id: tenantId, OR: expect.arrayContaining(or) } },
});

function branches(search: string, legacy: string[] = []) {
  return (buildCustomerSearchWhere('t-1', search, legacy).OR ?? []) as object[];
}

describe('buildCustomerSearchWhere', () => {
  it('requires every word in a name or email column ("Max Mustermann")', () => {
    const [name] = branches('Max Mustermann');
    const and = (name as { AND: { OR: unknown[] }[] }).AND;
    expect(and).toHaveLength(2);
    expect(and[0].OR).toContainEqual({ search_key: { contains: 'max' } });
    expect(and[1].OR).toContainEqual({
      email: { contains: 'Mustermann', mode: 'insensitive' },
    });
  });

  it.each([
    ['Grossmann', 'grossmann'],
    ['Groessmann', 'grossmann'],
    ['Größmann', 'grossmann'],
    ['Ozturk', 'ozturk'],
    ['Öztürk', 'ozturk'],
  ])(
    'folds the name word %s to %s (list, MCP and picker share it)',
    (input, key) => {
      const [name] = branches(input);
      const and = (name as { AND: { OR: unknown[] }[] }).AND;
      expect(and[0].OR).toContainEqual({ search_key: { contains: key } });
    },
  );

  it('keeps the raw name columns next to the folded key, so the exact spelling always matches', () => {
    const [name] = branches('Đorđević');
    const or = (name as { AND: { OR: unknown[] }[] }).AND[0].OR;
    expect(or).toContainEqual({
      last_name: { contains: 'Đorđević', mode: 'insensitive' },
    });
    expect(or).toContainEqual({ search_key: { contains: 'dordevic' } });
  });

  it.each(['+43 664 1234567', '0664 1234567', '06641234567'])(
    'normalizes the phone input %s to the same digits key',
    (input) => {
      expect(branches(input)).toContainEqual({
        OR: [
          { phone_digits: { contains: '06641234567' } },
          { further_phone_digits: { contains: '06641234567' } },
        ],
      });
    },
  );

  it('keeps exact and prefix search at the start of a further number (AUT-4905)', () => {
    expect(customerPhoneDigitsWhere('exact', '0316555')).toEqual({
      OR: [
        { phone_digits: { equals: '0316555' } },
        { further_phone_digits: { contains: ' 0316555 ' } },
      ],
    });
    expect(customerPhoneDigitsWhere('prefix', '0316')).toEqual({
      OR: [
        { phone_digits: { startsWith: '0316' } },
        { further_phone_digits: { contains: ' 0316' } },
      ],
    });
  });

  it('matches plates normalized like plate_normalized, tenant-scoped', () => {
    for (const input of ['W-12345AB', 'W12345AB', 'w 12345 ab']) {
      expect(branches(input)).toContainEqual(
        vehicleClause('t-1', [{ plate_normalized: { contains: 'W12345AB' } }]),
      );
    }
  });

  it('matches a VIN case-insensitively, tenant-scoped', () => {
    expect(branches('VWZZZ12345678901')).toContainEqual(
      vehicleClause('t-1', [
        { vin: { contains: 'VWZZZ12345678901', mode: 'insensitive' } },
      ]),
    );
  });

  it('adds no phone or vehicle branch for a plain short word', () => {
    expect(branches('Ma')).toHaveLength(1);
  });

  it('keeps legacy external id matches', () => {
    expect(branches('00123', ['c-1'])).toContainEqual({
      id: { in: ['c-1'] },
    });
  });
});
