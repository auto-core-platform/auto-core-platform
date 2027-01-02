import { describe, expect, it } from 'vitest';
import {
  buildEmailGreeting,
  buildLetterGreeting,
  buildRecipientName,
  pickSalutationSnapshot,
  type SalutationCustomer,
} from './customer-salutation.js';

const person = (extra: Partial<SalutationCustomer>): SalutationCustomer => ({
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
  ...extra,
});

describe('buildRecipientName', () => {
  it.each([
    [
      { salutation: 'MR', title: 'Dr.', title_suffix: 'BSc' },
      'de',
      'Herrn Dr. Max Muster, BSc',
    ],
    [{ salutation: 'MS' }, 'de', 'Frau Max Muster'],
    [
      { salutation: 'MR', title: 'Dr.', title_suffix: 'BSc' },
      'en',
      'Mr Dr. Max Muster, BSc',
    ],
    [{ title: 'Mag.' }, 'de', 'Mag. Max Muster'],
    [{ salutation: 'NEUTRAL' }, 'de', 'Max Muster'],
    [{}, 'de', 'Max Muster'],
    [{ title: '  ', title_suffix: ' ' }, 'de', 'Max Muster'],
  ] as const)('%j (%s) -> %s', (extra, language, expected) => {
    expect(buildRecipientName(person({ ...extra }), language)).toBe(expected);
  });

  it('keeps the company name and ignores personal fields for companies', () => {
    expect(
      buildRecipientName(
        person({
          type: 'COMPANY',
          company_name: 'Muster GmbH',
          salutation: 'MR',
          title: 'Dr.',
        }),
        'de',
      ),
    ).toBe('Muster GmbH');
  });
});

describe('buildLetterGreeting', () => {
  it.each([
    [{ salutation: 'MR', title: 'Dr.' }, 'de', 'Sehr geehrter Herr Dr. Muster'],
    [{ salutation: 'MS' }, 'de', 'Sehr geehrte Frau Muster'],
    [{ salutation: 'MR' }, 'en', 'Dear Mr Muster'],
    [{ salutation: 'MS' }, 'en', 'Dear Ms Muster'],
    [{ salutation: 'MR', title: 'Dr.' }, 'en', 'Dear Dr. Muster'],
    [{ salutation: 'NEUTRAL' }, 'de', 'Sehr geehrte Damen und Herren'],
    [{}, 'en', 'Dear Sir or Madam'],
    [
      { type: 'COMPANY', salutation: 'MR' },
      'de',
      'Sehr geehrte Damen und Herren',
    ],
    [{ salutation: 'COMPANY' }, 'de', 'Sehr geehrte Damen und Herren'],
    [
      { type: 'COMPANY', letter_salutation: 'Lieber Max' },
      'de',
      'Sehr geehrte Damen und Herren',
    ],
  ] as const)('%j (%s) -> %s', (extra, language, expected) => {
    expect(buildLetterGreeting(person({ ...extra }), language)).toBe(expected);
  });

  it('lets letter_salutation override the generated greeting', () => {
    expect(
      buildLetterGreeting(
        person({ salutation: 'MR', letter_salutation: 'Lieber Max' }),
        'de',
      ),
    ).toBe('Lieber Max');
  });

  it('ignores a blank letter_salutation', () => {
    expect(
      buildLetterGreeting(
        person({ salutation: 'MS', letter_salutation: '  ' }),
        'de',
      ),
    ).toBe('Sehr geehrte Frau Muster');
  });
});

describe('pickSalutationSnapshot', () => {
  it('keeps only the fields that are set', () => {
    expect(
      pickSalutationSnapshot({
        salutation: 'MR',
        title: null,
        title_suffix: 'BSc',
      }),
    ).toEqual({ salutation: 'MR', title_suffix: 'BSc' });
    expect(pickSalutationSnapshot({})).toEqual({});
  });
});

describe('buildEmailGreeting', () => {
  it('returns the generated greeting', () => {
    expect(buildEmailGreeting({ ...person({ salutation: 'MR' }) }, 'de')).toBe(
      'Sehr geehrter Herr Muster',
    );
  });

  it('returns undefined without name fields so the template keeps its neutral greeting', () => {
    expect(buildEmailGreeting({}, 'de')).toBeUndefined();
  });

  it.each(['Sehr geehrter Herr\nDr. Muster', 'Lieber\tMax', 'Lieber\u200BMax'])(
    'returns undefined when letter_salutation is not single-line text (%j)',
    (letter_salutation) => {
      expect(
        buildEmailGreeting(
          person({ salutation: 'MR', letter_salutation }),
          'de',
        ),
      ).toBeUndefined();
    },
  );
});

describe('a company without a contact person (AUT-2994)', () => {
  const company = {
    type: 'COMPANY' as const,
    company_name: 'Muster Taxi KG',
    first_name: '',
    last_name: '',
  };

  it('is addressed by the company name once, with the neutral greeting', () => {
    expect(buildRecipientName(company, 'de')).toBe('Muster Taxi KG');
    expect(buildLetterGreeting(company, 'de')).toBe(
      'Sehr geehrte Damen und Herren',
    );
  });
});
