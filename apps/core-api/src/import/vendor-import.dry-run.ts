import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import { errorRow } from './canonical-csv-cell.util.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  claimNumberedVendors,
  normalizeVendorRow,
  planVendorDryRunRow,
  vendorAccountKey,
  type VendorMatchContext,
  type VendorSnapshot,
} from './vendor-import.logic.js';
import type { VendorEmailHolder } from './vendor-import.email-match.js';
import {
  indexVendorTwin,
  type VendorTwinIndex,
} from './vendor-import.warnings.js';

export function indexBrandsForImport(
  brands: Array<{ id: number; name: string; normalized_name: string | null }>,
): Map<string, { id: number; name: string }> {
  const brandByName = new Map<string, { id: number; name: string }>();
  for (const brand of brands) {
    const entry = { id: brand.id, name: brand.name };
    brandByName.set(brand.name.trim().toLowerCase(), entry);
    if (brand.normalized_name) {
      brandByName.set(brand.normalized_name.trim().toLowerCase(), entry);
    }
  }
  return brandByName;
}

async function loadVendorMatchContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
): Promise<VendorMatchContext> {
  const [mappings, vendors, brands] = await Promise.all([
    prisma.externalIdMapping.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.VENDOR,
        source_system: sourceSystem,
      },
    }),
    prisma.vendor.findMany({
      where: { tenant_id: tenantId },
      include: { supportedBrands: { select: { id: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.brand.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, name: true, normalized_name: true },
    }),
  ]);

  const vendorByAccountNumber = new Map<string, string>();
  const vendorsByEmail = new Map<string, VendorEmailHolder[]>();
  const vendorById = new Map<string, VendorSnapshot>();
  const twins: VendorTwinIndex = new Map();

  for (const vendor of vendors) {
    if (vendor.account_number) {
      vendorByAccountNumber.set(
        vendorAccountKey(vendor.account_number),
        vendor.id,
      );
    }
    if (vendor.email) {
      const key = vendor.email.trim().toLowerCase();
      const holders = vendorsByEmail.get(key) ?? [];
      holders.push({
        id: vendor.id,
        name: vendor.name,
        account_number: vendor.account_number,
      });
      vendorsByEmail.set(key, holders);
    }
    indexVendorTwin(twins, vendor.id, vendor);
    vendorById.set(vendor.id, {
      name: vendor.name,
      account_number: vendor.account_number,
      email: vendor.email,
      address_street: vendor.address_street,
      address_zip: vendor.address_zip,
      address_city: vendor.address_city,
      address_country: vendor.address_country,
      brand_ids: vendor.supportedBrands.map((b) => b.id),
      phone: vendor.phone,
      own_customer_number: vendor.own_customer_number,
      vat_id: vendor.vat_id,
      iban: vendor.iban,
      bic: vendor.bic,
      payment_term_days: vendor.payment_term_days,
      skonto_days: vendor.skonto_days,
      skonto_percent:
        vendor.skonto_percent == null ? null : Number(vendor.skonto_percent),
      contacts: vendor.contacts,
    });
  }

  return {
    mappingByExternalId: new Map(
      mappings.map((row) => [row.external_id, row.entity_id]),
    ),
    vendorByAccountNumber,
    vendorsByEmail,
    vendorById,
    claimedVendorIds: new Set(),
    brandByName: indexBrandsForImport(brands),
    externalIdSeenInFile: new Map(),
    accountNumberSeenInFile: new Map(),
    twins,
  };
}

function planVendorCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  context: VendorMatchContext,
): DryRunRowResult {
  const normalized = normalizeVendorRow(record, input.mapping, context);
  if (!normalized.row) {
    const extId = input.mapping.external_id
      ? (record[input.mapping.external_id]?.trim() ?? null)
      : null;
    return errorRow(
      rowNo,
      extId || null,
      normalized.issues,
      normalized.warnings,
    );
  }
  return planVendorDryRunRow(
    rowNo,
    normalized.row,
    context,
    input.options,
    normalized.warnings,
  );
}

/** Plans every row of a canonical vendors.csv against the tenant's vendors and brands. */
export async function planVendorDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const context = await loadVendorMatchContext(
    prisma,
    input.tenantId,
    input.sourceSystem,
  );
  claimNumberedVendors(
    parsed.rows.map((row) => rowToRecord(parsed.headers, row)),
    input.mapping,
    context,
  );
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.VENDOR,
    input.planBudget,
  );
  return planParsedCsvRowsWithBudget(
    parsed,
    input.planBudget,
    (rowNo, record) => {
      const extId = input.mapping.external_id
        ? (record[input.mapping.external_id]?.trim() ?? null)
        : null;
      return guardDryRunGroupCap(oversized, rowNo, extId || null, () =>
        planVendorCsvRow(rowNo, record, input, context),
      );
    },
  );
}
