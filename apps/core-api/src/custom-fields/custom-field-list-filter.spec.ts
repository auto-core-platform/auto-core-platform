import { describe, expect, it } from 'vitest';
import { CustomFieldType } from '@prisma/client';
import { buildCustomFieldListFilters } from './custom-field-list-filter.js';

const definitions = [
  { key: 'flotte', type: CustomFieldType.TEXT, options: null, archived: false },
];

const contains = (value: string) =>
  buildCustomFieldListFilters(
    definitions,
    new URLSearchParams([['cf.flotte[contains]', value]]),
  );

describe('custom field list filter "contains" (AUT-3528)', () => {
  it.each(['fuhrpark', 'FUHRPARK'])(
    'matches "%s" without regard to case',
    (value) => {
      expect(contains(value)).toEqual([
        {
          custom_fields: {
            path: ['flotte'],
            string_contains: value,
            mode: 'insensitive',
          },
        },
      ]);
    },
  );

  it('keeps LIKE metacharacters literal', () => {
    expect(contains('50%_x')).toEqual([
      {
        custom_fields: {
          path: ['flotte'],
          string_contains: '50\\%\\_x',
          mode: 'insensitive',
        },
      },
    ]);
  });
});
