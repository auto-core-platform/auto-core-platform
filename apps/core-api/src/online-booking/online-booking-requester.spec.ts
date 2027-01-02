import { describe, expect, it } from 'vitest';
import { ERASED_BOOKING_EMAIL } from '../custom-fields/customer-erasure-residue.js';
import {
  deviatingRequester,
  newRequesterPhone,
  unknownRequesterPhone,
} from './online-booking-requester.js';

const MAX = {
  first_name: 'Max',
  last_name: 'Mustermann',
  company_name: null,
  phone: '0664 1234567',
};
const request = (customer_name: string, phone: string | null) => ({
  customer_name,
  phone,
  email_normalized: 'max@example.at',
});

describe('online booking requester (AUT-3778)', () => {
  it('reports a different number and name against the customer', () => {
    const petra = request('Petra Mustermann', '+43 699 11122233');
    expect(newRequesterPhone(petra, MAX)).toBe('+43 699 11122233');
    expect(deviatingRequester(petra, MAX)).toEqual({
      name: 'Petra Mustermann',
      phone: '+43 699 11122233',
    });
  });

  it('treats the same number in another format and the same name in other casing as equal', () => {
    const same = request('  max   MUSTERMANN ', '+43 664 1234567');
    expect(newRequesterPhone(same, MAX)).toBeNull();
    expect(deviatingRequester(same, MAX)).toBeNull();
    expect(deviatingRequester(request('Mustermann Max', null), MAX)).toBeNull();
  });

  it('knows a further number, but still names it as the one to call back (AUT-4905)', () => {
    const atWork = request('Max Mustermann', '+43 316 555123');
    const holder = {
      ...MAX,
      further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
    };
    expect(newRequesterPhone(atWork, holder)).toBe('+43 316 555123');
    expect(unknownRequesterPhone(atWork, holder)).toBeNull();
    expect(deviatingRequester(atWork, holder)).toBeNull();
    expect(unknownRequesterPhone(atWork, MAX)).toBe('+43 316 555123');
  });

  it('matches a company customer by its company name', () => {
    const company = {
      first_name: '',
      last_name: '',
      company_name: 'Bau GmbH',
      phone: null,
    };
    expect(deviatingRequester(request('bau gmbh', null), company)).toBeNull();
  });

  it('shows nothing for an erased request', () => {
    expect(
      deviatingRequester(
        {
          ...request('Anonymisiert', null),
          email_normalized: ERASED_BOOKING_EMAIL,
        },
        MAX,
      ),
    ).toBeNull();
  });
});
