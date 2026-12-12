/**
 * Some writers log a type in UPPER_SNAKE (`CATALOG_ITEM`) while the audit extension logs the Prisma model name
 * (`CatalogItem`). For the type filter they are one type: canonical name -> every spelling found in audit_logs.
 */
const ENTITY_TYPE_SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  CatalogItem: ['CatalogItem', 'CATALOG_ITEM'],
  Customer: ['Customer', 'CUSTOMER'],
  Vehicle: ['Vehicle', 'VEHICLE'],
};

const CANONICAL_BY_SPELLING = new Map(
  Object.entries(ENTITY_TYPE_SPELLINGS).flatMap(([canonical, spellings]) =>
    spellings.map((spelling) => [spelling, canonical] as const),
  ),
);

export const canonicalAuditEntityType = (entityType: string): string =>
  CANONICAL_BY_SPELLING.get(entityType) ?? entityType;

/** All stored spellings that a filter on this type has to match. */
export const auditEntityTypeSpellings = (entityType: string): string[] => [
  ...(ENTITY_TYPE_SPELLINGS[canonicalAuditEntityType(entityType)] ?? [
    entityType,
  ]),
];

/** Distinct canonical types, sorted. */
export const canonicalAuditEntityTypes = (entityTypes: string[]): string[] =>
  [...new Set(entityTypes.map(canonicalAuditEntityType))].sort();
