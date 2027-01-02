import { describe, expect, it } from 'vitest';
import { buildExpectedValuesWhere } from './vehicle-field-conflict.js';

describe('buildExpectedValuesWhere (AUT-3634)', () => {
  it('lets each written field hold the seen value or the new one', () => {
    expect(
      buildExpectedValuesWhere({ engine_code: null }, { engine_code: 'CUUB' }),
    ).toEqual({
      AND: [{ OR: [{ engine_code: null }, { engine_code: 'CUUB' }] }],
    });
  });

  it('compares the first registration as the stored date', () => {
    const next = new Date('2020-02-02T00:00:00.000Z');

    expect(
      buildExpectedValuesWhere(
        { first_registration_date: '2019-05-01T00:00:00.000Z' },
        { first_registration_date: next },
      ),
    ).toEqual({
      AND: [
        {
          OR: [
            {
              first_registration_date: new Date('2019-05-01T00:00:00.000Z'),
            },
            { first_registration_date: next },
          ],
        },
      ],
    });
  });

  it('guards nothing for fields that are not written or without expected values', () => {
    expect(
      buildExpectedValuesWhere({ model: 'Golf' }, { make: 'VW' }),
    ).toBeUndefined();
    expect(buildExpectedValuesWhere(undefined, { make: 'VW' })).toBeUndefined();
  });
});
