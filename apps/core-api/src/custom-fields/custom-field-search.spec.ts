import { CustomFieldType } from '@prisma/client';
import {
  buildCustomFieldSearchClauses,
  searchableFor,
} from './custom-field-search.js';

const def = (
  key: string,
  type: CustomFieldType,
  searchable: boolean,
  archived = false,
) => ({ key, type, options: null, archived, searchable });

describe('custom field search', () => {
  it('stores searchable only for TEXT and SELECT fields', () => {
    expect(searchableFor(CustomFieldType.TEXT, true)).toBe(true);
    expect(searchableFor(CustomFieldType.SELECT, true)).toBe(true);
    expect(searchableFor(CustomFieldType.NUMBER, true)).toBe(false);
    expect(searchableFor(CustomFieldType.TEXT, undefined)).toBe(false);
  });

  it('builds one case-insensitive contains clause per searchable field', () => {
    const clauses = buildCustomFieldSearchClauses(
      [
        def('schluessel', CustomFieldType.TEXT, true),
        def('farbe', CustomFieldType.SELECT, true),
        def('notiz', CustomFieldType.TEXT, false),
        def('km', CustomFieldType.NUMBER, true),
        def('alt', CustomFieldType.TEXT, true, true),
      ],
      ' Brett 17 ',
    );
    expect(clauses).toEqual([
      {
        custom_fields: {
          path: ['schluessel'],
          string_contains: 'Brett 17',
          mode: 'insensitive',
        },
      },
      {
        custom_fields: {
          path: ['farbe'],
          string_contains: 'Brett 17',
          mode: 'insensitive',
        },
      },
    ]);
  });

  it('escapes LIKE metacharacters and returns nothing without search or definitions', () => {
    const defs = [def('a', CustomFieldType.TEXT, true)];
    expect(
      buildCustomFieldSearchClauses(defs, '50%_x')[0].custom_fields,
    ).toMatchObject({
      string_contains: '50\\%\\_x',
    });
    expect(buildCustomFieldSearchClauses(defs, '  ')).toEqual([]);
    expect(buildCustomFieldSearchClauses(defs, undefined)).toEqual([]);
    expect(buildCustomFieldSearchClauses(null, 'x')).toEqual([]);
  });
});
