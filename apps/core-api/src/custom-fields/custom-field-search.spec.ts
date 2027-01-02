import { describe, expect, it } from 'vitest';
import { CustomFieldType } from '@prisma/client';
import {
  buildCustomFieldSearchClauses,
  customFieldHit,
  searchableFor,
} from './custom-field-search.js';

const def = (
  key: string,
  type: CustomFieldType,
  searchable: boolean,
  archived = false,
) => ({ key, type, options: null, archived, searchable });

describe('custom field search', () => {
  it.each([
    [CustomFieldType.TEXT, true, true],
    [CustomFieldType.SELECT, true, true],
    [CustomFieldType.NUMBER, true, false],
    [CustomFieldType.TEXT, undefined, false],
  ])(
    'stores searchable for %s requested=%s as %s',
    (type, requested, stored) => {
      expect(searchableFor(type, requested)).toBe(stored);
    },
  );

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

  it.each([
    ['fuhrpark', 'Flotte: Fuhrpark West'],
    ['Nord', null],
    ['  ', null],
  ])('names the searchable field that matches "%s"', (term, expected) => {
    const defs = [
      { ...def('notiz', CustomFieldType.TEXT, false), label: 'Notiz' },
      { ...def('flotte', CustomFieldType.TEXT, true), label: 'Flotte' },
    ];
    expect(
      customFieldHit(defs, { notiz: 'Nord', flotte: 'Fuhrpark West' }, term),
    ).toBe(expected);
    expect(customFieldHit(defs, null, term)).toBeNull();
  });
});
