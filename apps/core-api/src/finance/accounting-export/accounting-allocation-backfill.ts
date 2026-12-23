import { InvoiceTaxMode, type Prisma } from '@prisma/client';
import { isInvoiceSnapshotV2 } from '../../invoices/invoice-snapshot-v2.validation.js';
import type { AccountingLineResolutionInput } from '../accounting-profile/accounting-profile.resolver.js';
import { resolveSourceCategoryKey } from '../accounting-profile/accounting-profile.resolver.js';
import {
  normalizeAccountingTaxRate,
  type ResolvedAccountingAllocation,
} from '../accounting-profile/accounting-profile.types.js';
import { parseAllocation } from './accounting-export-booking-rows.js';

/** Lines the export cannot book: no usable account on the line nor in the frozen snapshot. */
export function findLinesWithoutAllocation<
  T extends { id: string; accounting_snapshot: unknown },
>(items: T[], snapshot: unknown): { item: T; lineNumber: number }[] {
  if (!isInvoiceSnapshotV2(snapshot)) {
    return [];
  }
  return items.flatMap((item, index) =>
    parseAllocation(item.accounting_snapshot) ||
    parseAllocation(
      snapshot.items.find((line) => line.id === item.id)?.accounting_allocation,
    )
      ? []
      : [{ item, lineNumber: index + 1 }],
  );
}

/**
 * The allocation written to a line that has none. Tax treatment and BU key come
 * from the profile rule of the line's category when there is one.
 */
export function buildBackfilledAllocation(input: {
  revenueAccount: string;
  debtorAccount: string;
  countryIso: 'AT' | 'DE';
  profile: { profile_code: string | null; version: number };
  category: AccountingLineResolutionInput;
  suggestion: ResolvedAccountingAllocation | null;
}): ResolvedAccountingAllocation & Prisma.InputJsonObject {
  const { category, suggestion } = input;
  return {
    profileCode: input.profile.profile_code,
    profileVersion: input.profile.version,
    sourceCategoryKey: resolveSourceCategoryKey(category),
    sourceCategoryLabel: category.sourceCategoryLabel,
    revenueAccount: input.revenueAccount,
    debtorAccount: input.debtorAccount,
    taxMode:
      category.taxMode === InvoiceTaxMode.MARGIN_SCHEME
        ? 'MARGIN_SCHEME'
        : 'STANDARD',
    taxRate: normalizeAccountingTaxRate(category.taxRate),
    taxTreatment: suggestion?.taxTreatment ?? 'automatic',
    buKey: suggestion?.buKey ?? null,
    countryIso: input.countryIso,
    currency: 'EUR',
  };
}
