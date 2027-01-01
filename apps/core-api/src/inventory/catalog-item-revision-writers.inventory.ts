/**
 * AUT-928 / ADR-0037 A2: inventoried writers of `catalog_items`.
 * The guard test `catalog-item-revision-writers.spec.ts` must stay in sync with this list.
 *
 * Evidence summary (2026-11-09):
 * - Application Prisma writers (below); no raw `UPDATE catalog_items` in `apps/core-api/src`.
 * - Seeds/jobs: `prisma/fixtures/inventory.fixture.ts` (upsert/update); UI-audit seed EAN/OEM codes (updateMany, AUT-1448); `clean-db.ts` (deleteMany).
 * - Imports: supplier price list apply and part import apply (create/update); import undo (updateMany + deleteMany recreate path).
 * - Deactivate / reactivate / delete (AUT-3143): `updateMany` of `deactivated_at`, `deleteMany` of an unused part.
 * - Stock limits by bulk change and import (AUT-4903): `updateMany` with the old `updatedAt`, only to raise the revision.
 * - Workshop JIT catalog line: `updateMany` + `create`.
 * - Part replacement (AUT-4581): `create` of the unknown new part; `updateMany` of `superseded_by_id`, undone by the undo.
 * - E2E/tests create parts directly via Prisma (not request-time writers).
 * - Existing DB triggers on `catalog_items`: none before AUT-928 migration.
 * - Prisma `catalogItem.update` RETURNING: validated in `catalog-item-revision.e2e-spec.ts`.
 */
export const REGISTERED_CATALOG_ITEM_WRITER_PATHS = [
  'brand/brand-merge.helpers.ts',
  'import/import-undo-writer.ts',
  'import/import-undo.service.ts',
  'import/part-import.apply.ts',
  'import/supplier-price-list-import.apply.ts',
  'inventory/catalog-item-lifecycle.service.ts',
  'inventory/catalog-item-stock-level.ts',
  'inventory/guarded-price/guarded-price-txe.ts',
  'inventory/inventory-item-mutations.service.ts',
  'inventory/inventory.service.ts',
  'parts-pricing/import/price-import.service.ts',
  'prisma/fixtures/clean-db.ts',
  'prisma/fixtures/inventory.fixture.ts',
  'prisma/ui-audit-seed/ui-audit-catalog-codes.ts',
  'purchase/purchase-replacement.service.ts',
  'purchase/purchase-replacement.undo.ts',
  'workshop/workshop-catalog-line.service.ts',
] as const;
