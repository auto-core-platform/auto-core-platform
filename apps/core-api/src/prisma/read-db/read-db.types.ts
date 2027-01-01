import type { Prisma } from '@prisma/client';

/**
 * Tables and columns that reports may read through Kysely (ADR-0060). A query sees no other column, also with
 * `selectAll`. Every table must carry `tenant_id`. The names are database names: check `@map` and `@@map` in
 * `schema.prisma` before you add one.
 */
const READ_COLUMNS = {
  inventory_transactions: [
    'tenant_id',
    'site_id',
    'item_id',
    'location_id',
    'seq',
    'type',
    'quantity',
    'cost_basis',
    'reference_id',
    'movement_group_id',
    'reversal_of_transaction_id',
    'createdAt',
  ],
  catalog_items: ['tenant_id', 'id', 'sku', 'name'],
} as const satisfies {
  [Table in keyof Scalars]: readonly ['tenant_id', ...(keyof Scalars[Table])[]];
};

type Scalars = {
  inventory_transactions: Prisma.$InventoryTransactionPayload['scalars'];
  catalog_items: Prisma.$CatalogItemPayload['scalars'];
};

export type ReadTables = {
  [Table in keyof Scalars]: Pick<
    Scalars[Table],
    Extract<(typeof READ_COLUMNS)[Table][number], keyof Scalars[Table]>
  >;
};

export function isReadTable(name: string): name is keyof ReadTables {
  return Object.hasOwn(READ_COLUMNS, name);
}

export function readColumns(table: keyof ReadTables): readonly string[] {
  return READ_COLUMNS[table];
}
