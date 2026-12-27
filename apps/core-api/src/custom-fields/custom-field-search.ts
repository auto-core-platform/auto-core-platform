import { CustomFieldType, type Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import type { CustomFieldDefinitionLike } from './custom-fields.validation.js';

const SEARCHABLE_TYPES: readonly CustomFieldType[] = [
  CustomFieldType.TEXT,
  CustomFieldType.SELECT,
];

/** Only TEXT and SELECT values can be searched; the flag is ignored (stored false) for other types. */
export function searchableFor(
  type: CustomFieldType,
  requested: boolean | undefined,
): boolean {
  return requested === true && SEARCHABLE_TYPES.includes(type);
}

/** Update data of the display options (AUT-2191); only the flags the caller sent. */
export function displayUpdateData(
  type: CustomFieldType,
  dto: { searchable?: boolean; show_as_column?: boolean },
): { searchable?: boolean; show_as_column?: boolean } {
  return {
    ...(dto.searchable !== undefined
      ? { searchable: searchableFor(type, dto.searchable) }
      : {}),
    ...(dto.show_as_column !== undefined
      ? { show_as_column: dto.show_as_column }
      : {}),
  };
}

export type CustomFieldSearchClause = { custom_fields: Prisma.JsonFilter };

type SearchableDefinition = CustomFieldDefinitionLike & {
  searchable?: boolean;
};

function isSearched(def: SearchableDefinition): boolean {
  return (
    !def.archived &&
    def.searchable === true &&
    SEARCHABLE_TYPES.includes(def.type)
  );
}

/** "Label: value" of the first searchable field that contains the term, to show why a record was found. */
export function customFieldHit(
  definitions: readonly (SearchableDefinition & { label: string })[],
  values: unknown,
  search: string,
): string | null {
  const term = search.trim().toLowerCase();
  if (!term || !values || typeof values !== 'object') return null;
  for (const def of definitions.filter(isSearched)) {
    const value = (values as Record<string, unknown>)[def.key];
    if (typeof value === 'string' && value.toLowerCase().includes(term)) {
      return `${def.label}: ${value}`;
    }
  }
  return null;
}

/** One case-insensitive "contains" clause per active searchable field, to be OR-ed into a search. */
export function buildCustomFieldSearchClauses(
  definitions: readonly SearchableDefinition[] | null,
  search: string | undefined,
): CustomFieldSearchClause[] {
  const term = search?.trim();
  if (!definitions || !term) return [];
  return definitions.filter(isSearched).map((def) => ({
    custom_fields: {
      path: [def.key],
      string_contains: escapeLike(term),
      mode: 'insensitive' as const,
    },
  }));
}
