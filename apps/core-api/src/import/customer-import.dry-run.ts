import {
  CustomFieldEntity,
  ImportEntityType,
  ImportRowAction,
} from '@prisma/client';
import { findErasedCustomerIds } from '../audit/audit-erased-customers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { FileBillToIndex } from './customer-import.file-bill-to.js';
import {
  customerNameKey,
  normalizeCustomerRow,
  planCustomerDryRunRow,
  type CustomFieldsDryRunContext,
  type CustomerMatchContext,
  markPayerWithEarlierDependents,
  warnOnBillToChain,
  warnOnUnknownBillTo,
} from './customer-import.logic.js';
import { pickCustomerAuditSnapshot } from './import-audit.util.js';
import { REVEAL_CUSTOMER_PHONES } from '../customer/customer-phones.js';
import { normalizeMatchEmail } from '../customer/customer-match.util.js';
import { planParsedCsvRowsWithBudget } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  guardDryRunGroupCap,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import {
  extractCustomFieldMappings,
  loadValidatedImportCustomFieldDefs,
} from './import-custom-fields.util.js';

type CustomerRecord = {
  id: string;
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
};

/** The name key an existing customer is compared under, as the dry run has always built it. */
function existingCustomerNameKey(customer: CustomerRecord): string {
  if (customer.type === 'COMPANY' && customer.company_name) {
    return `company:${customer.company_name.trim().toLowerCase()}`;
  }
  return `person:${customer.first_name.trim().toLowerCase()}|${customer.last_name.trim().toLowerCase()}`;
}

/** The customer's bill-to as its external id, so a re-import compares like with like; empty without the column. */
function billToSnapshotField(
  customer: { default_bill_to_customer_id: string | null },
  includeBillTo: boolean,
  externalIdByEntityId: ReadonlyMap<string, string>,
): { bill_to_external_id?: string | null } {
  if (!includeBillTo) {
    return {};
  }
  return {
    bill_to_external_id:
      externalIdByEntityId.get(customer.default_bill_to_customer_id ?? '') ??
      null,
  };
}

async function loadCustomerMatchContext(
  prisma: PrismaService,
  tenantId: string,
  sourceSystem: string,
  includeCustomFields: boolean,
  includePriceGroups: boolean,
  includeBillTo: boolean,
): Promise<CustomerMatchContext> {
  const mappings = await prisma.externalIdMapping.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: ImportEntityType.CUSTOMER,
      source_system: sourceSystem,
    },
  });
  const mappingByExternalId = new Map(
    mappings.map((row) => [row.external_id, row.entity_id]),
  );

  const [customers, erasedCustomerIds, priceGroups] = await Promise.all([
    prisma.customer.findMany({
      where: { tenant_id: tenantId },
      omit: REVEAL_CUSTOMER_PHONES,
    }),
    findErasedCustomerIds(prisma, tenantId),
    includePriceGroups
      ? prisma.laborPriceGroup.findMany({
          where: { tenant_id: tenantId },
          select: { id: true, code: true },
        })
      : Promise.resolve(null),
  ]);
  const externalIdByEntityId = new Map(
    mappings.map((row) => [row.entity_id, row.external_id]),
  );
  const priceGroupCodeById = new Map(
    (priceGroups ?? []).map((g) => [g.id, g.code]),
  );
  const customerByEmail = new Map<
    string,
    Array<{ id: string; record: Record<string, unknown> }>
  >();
  const customerById = new Map<string, Record<string, unknown>>();
  const duplicateNameKeys = new Set<string>();

  for (const customer of customers) {
    const snapshot: Record<string, unknown> = {
      ...pickCustomerAuditSnapshot(customer),
      phone_kind: customer.phone_kind,
      phone_note: customer.phone_note,
      further_phones: customer.further_phones,
    };
    if (includeCustomFields) {
      snapshot.custom_fields = customer.custom_fields;
    }
    if (priceGroups) {
      snapshot.labor_price_group_code = customer.labor_price_group_id
        ? (priceGroupCodeById.get(customer.labor_price_group_id) ?? null)
        : null;
    }
    Object.assign(
      snapshot,
      billToSnapshotField(customer, includeBillTo, externalIdByEntityId),
    );
    customerById.set(customer.id, snapshot);
    const emailKey = normalizeMatchEmail(customer.email);
    if (emailKey) {
      const holders = customerByEmail.get(emailKey) ?? [];
      holders.push({ id: customer.id, record: snapshot });
      customerByEmail.set(emailKey, holders);
    }
    duplicateNameKeys.add(existingCustomerNameKey(customer));
  }

  return {
    erasedCustomerIds,
    mappingByExternalId,
    customerByEmail,
    customerById,
    duplicateNameKeys,
    externalIdSeenInFile: new Map<string, number>(),
    emailHoldersInFile: new Map(),
    externalIdByEntityId,
    priceGroupCodes: priceGroups
      ? new Set(priceGroups.map((g) => g.code))
      : undefined,
  };
}

function planCustomerCsvRow(
  rowNo: number,
  record: Record<string, string>,
  input: ImportDryRunInput,
  context: CustomerMatchContext,
  customFieldsContext?: CustomFieldsDryRunContext,
): DryRunRowResult {
  const normalized = normalizeCustomerRow(
    record,
    input.mapping,
    input.options,
    customFieldsContext,
    context.priceGroupCodes,
  );
  if (normalized.row) {
    normalized.row = markPayerWithEarlierDependents(
      warnOnBillToChain(
        warnOnUnknownBillTo(normalized.row, context, normalized.warnings),
        context,
        normalized.warnings,
      ),
      context,
    );
  }
  if (!normalized.row) {
    return {
      row_no: rowNo,
      external_id: record[input.mapping.external_id ?? ''] ?? null,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: normalized.issues,
      warnings: normalized.warnings,
      normalized: null,
    };
  }

  const planned = planCustomerDryRunRow(
    rowNo,
    normalized.row,
    context,
    input.options,
    normalized.warnings,
  );
  if (planned.action === ImportRowAction.CREATE) {
    context.duplicateNameKeys.add(customerNameKey(normalized.row));
  }
  return planned;
}

/** Plans every customer row of an upload, in file order. */
export async function planCustomerDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
  fileBillToIndex = new FileBillToIndex(),
): Promise<DryRunRowResult[]> {
  const mappedFields = extractCustomFieldMappings(input.mapping);
  const defsByKey = await loadValidatedImportCustomFieldDefs(
    prisma,
    input.tenantId,
    CustomFieldEntity.CUSTOMER,
    mappedFields,
  );
  const customFieldsContext: CustomFieldsDryRunContext = {
    mappedFields,
    defsByKey,
  };
  const context = await loadCustomerMatchContext(
    prisma,
    input.tenantId,
    input.sourceSystem,
    mappedFields.length > 0,
    Boolean(input.mapping.labor_price_group_code),
    Boolean(input.mapping.bill_to_external_id),
  );
  const fileBillTo = await fileBillToIndex.load(input, parsed);
  context.fileExternalIds = fileBillTo.ids;
  context.payersWithEarlierDependents = fileBillTo.payersWithEarlierDependents;
  context.fileBillToById = fileBillTo.billToById;
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    ImportEntityType.CUSTOMER,
    input.planBudget,
  );
  return planParsedCsvRowsWithBudget(
    parsed,
    input.planBudget,
    (rowNo, record) =>
      guardDryRunGroupCap(
        oversized,
        rowNo,
        record[input.mapping.external_id ?? ''] ?? null,
        () =>
          planCustomerCsvRow(
            rowNo,
            record,
            input,
            context,
            customFieldsContext,
          ),
      ),
  );
}
