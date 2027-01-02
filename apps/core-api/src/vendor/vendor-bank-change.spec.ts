import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ibanChangeColumns } from './vendor-bank-change.js';

describe('ibanChangeColumns (AUT-3702)', () => {
  const now = new Date('2026-03-10T23:30:00Z');
  const confirmation = { contactName: ' Huber ', confirmedOn: '2026-03-11' };

  it('writes nothing while the IBAN stays', () => {
    expect(ibanChangeColumns('A', undefined, undefined, 'u', now)).toBeNull();
    expect(ibanChangeColumns('A', 'A', undefined, 'u', now)).toBeNull();
  });

  it('needs no confirmation for the first IBAN', () => {
    expect(ibanChangeColumns(null, 'A', undefined, 'u', now)).toEqual({
      bank_confirmation_id: null,
    });
  });

  it('stores the trimmed confirmation, counting the day in Vienna', () => {
    const columns = ibanChangeColumns('A', null, confirmation, 'u', now);
    expect(columns?.confirmation).toMatchObject({
      id: columns?.bank_confirmation_id,
      contact_name: 'Huber',
      actor_user_id: 'u',
    });
  });

  it.each([
    undefined,
    { contactName: '  ', confirmedOn: '2026-03-10' },
    { contactName: 'X', confirmedOn: '2026-03-12' },
    { contactName: 'X', confirmedOn: '2026-02-30' },
    { contactName: 'X', confirmedOn: 'gestern' },
  ])('rejects a missing or impossible confirmation %j', (input) => {
    expect(() => ibanChangeColumns('A', 'B', input, 'u', now)).toThrow(
      BadRequestException,
    );
  });
});
