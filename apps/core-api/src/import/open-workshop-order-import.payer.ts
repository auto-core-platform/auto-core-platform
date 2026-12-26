import { ConflictException } from '@nestjs/common';
import { CostBearer, ImportEntityType, type Prisma } from '@prisma/client';
import {
  laborRateOf,
  mostExactPayerRows,
  pickCostBearerPayer,
} from '../invoices/invoice-split.helpers.js';
import {
  toIsoDate,
  validRateSelect,
} from '../labor/labor-price-group-rate.helpers.js';
import { SPLIT_INVOICING_DISABLED_CODE } from '../workshop/workshop-cost-bearer.helpers.js';
import {
  CANONICAL_ROW_ISSUE_CODES,
  loadImportMappingRows,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { ImportRowDomainError } from './import-apply.errors.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { ImportRowIssue } from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  type ImportedOrder,
  type LinePayer,
} from './open-workshop-order-import.types.js';

const FIELD = 'payer_customer_external_id';

export type PayerContext = {
  splitInvoicing: boolean;
  customerIds: Map<string, string>;
  /** Payers the finance settings name per cost bearer. */
  configuredPayers: Array<
    Parameters<typeof pickCostBearerPayer>[0][number] & {
      cost_bearer: CostBearer;
    }
  >;
};

/** Reads run in the preview and again in the apply transaction. */
type PayerClient = Pick<
  Prisma.TransactionClient,
  'externalIdMapping' | 'financeSettings' | 'costBearerPayer'
>;

/** The payer settings as invoicing reads them, with the labor rate valid today. */
export function loadConfiguredPayers(
  prisma: PayerClient,
  tenantId: string,
): Promise<PayerContext['configuredPayers']> {
  return prisma.costBearerPayer.findMany({
    where: { tenant_id: tenantId },
    select: {
      cost_bearer: true,
      brand_id: true,
      legal_entity_id: true,
      payer_customer_id: true,
      labor_price_group: {
        select: {
          hourly_rate: true,
          is_active: true,
          rates: validRateSelect(toIsoDate(new Date())),
        },
      },
    },
  });
}

export async function loadPayerContext(
  prisma: PayerClient,
  input: Pick<ImportDryRunInput, 'tenantId' | 'sourceSystem'>,
  payerExternalIds: string[],
): Promise<PayerContext> {
  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: input.tenantId },
    select: { split_invoicing_enabled: true },
  });
  const customers = await loadImportMappingRows(
    prisma,
    input,
    ImportEntityType.CUSTOMER,
    'external_id',
    payerExternalIds,
  );
  return {
    splitInvoicing: settings?.split_invoicing_enabled === true,
    customerIds: new Map(
      customers.map((row) => [row.external_id, row.entity_id]),
    ),
    configuredPayers: await loadConfiguredPayers(prisma, input.tenantId),
  };
}

type PayerCheck = { errors: ImportRowIssue[]; warnings: ImportRowIssue[] };

const failed = (issue: ImportRowIssue): PayerCheck => ({
  errors: [issue],
  warnings: [],
});

function mismatch(message: string): PayerCheck {
  return failed({
    code: OPEN_ORDER_ISSUES.PAYER_MISMATCH,
    message,
    field: FIELD,
  });
}

type PayerOrder = Pick<
  ImportedOrder,
  'vehicle_brand_id' | 'legal_entity_id' | 'warranty_provider_ids'
>;

/** The payer invoicing would pick, or why it would pick none. */
function resolvePayer(
  bearer: CostBearer,
  order: PayerOrder,
  ctx: Pick<PayerContext, 'configuredPayers'>,
): ReturnType<typeof pickCostBearerPayer> | { issue: ImportRowIssue } {
  const rows = ctx.configuredPayers.filter((row) => row.cost_bearer === bearer);
  // A running warranty of the vehicle is billed before any setting, as invoicing does.
  const [provider, ...others] = order.warranty_provider_ids ?? [];
  const legalEntityId = order.legal_entity_id ?? null;
  if (provider && others.length === 0) {
    const named = rows.filter((row) => row.payer_customer_id === provider);
    const [row] = mostExactPayerRows(
      named,
      order.vehicle_brand_id,
      legalEntityId,
    );
    return {
      payerCustomerId: provider,
      laborHourlyRate: row ? laborRateOf(row.labor_price_group) : null,
    };
  }
  try {
    return pickCostBearerPayer(
      rows,
      bearer,
      order.vehicle_brand_id,
      legalEntityId,
    );
  } catch (error) {
    if (!(error instanceof ConflictException)) throw error;
    const { code } = error.getResponse() as { code: string };
    return { issue: { code, message: error.message, field: FIELD } };
  }
}

/** Warranty and goodwill are billed to the payer of the finance settings, so the file must name the same one. */
function checkConfiguredPayer(
  bearer: CostBearer,
  payerId: string,
  order: ImportedOrder,
  ctx: PayerContext,
): PayerCheck {
  const payer = resolvePayer(bearer, order, ctx);
  if ('issue' in payer) return { errors: [], warnings: [payer.issue] };
  return payer.payerCustomerId === payerId
    ? { errors: [], warnings: [] }
    : mismatch(`${bearer} is billed to another payer in the settings`);
}

/** Hourly rate ACP bills labor of this cost bearer at, or null when the line keeps its own price. */
export function payerLaborRate(
  bearer: CostBearer,
  order: PayerOrder,
  ctx: Pick<PayerContext, 'configuredPayers'>,
): Prisma.Decimal | null {
  if (bearer === CostBearer.CUSTOMER || bearer === CostBearer.INTERNAL) {
    return null;
  }
  const payer = resolvePayer(bearer, order, ctx);
  return 'issue' in payer ? null : payer.laborHourlyRate;
}

export function checkSplitInvoicing(
  bearer: CostBearer,
  ctx: Pick<PayerContext, 'splitInvoicing'>,
): ImportRowIssue[] {
  return bearer === CostBearer.CUSTOMER || ctx.splitInvoicing
    ? []
    : [
        {
          code: SPLIT_INVOICING_DISABLED_CODE,
          message: 'Only the cost bearer CUSTOMER is possible in this tenant',
          field: 'cost_bearer',
        },
      ];
}

/**
 * Compares the payer of the file with the one ACP will bill. ACP derives the payer from the order and the finance
 * settings and stores none per line, so another payer in the file must not be lost silently.
 */
export function checkPayer(
  input: {
    bearer: CostBearer;
    payerExternalId: string | null;
    order: ImportedOrder;
    required: boolean;
  },
  ctx: PayerContext,
): PayerCheck {
  const { bearer, payerExternalId, order, required } = input;
  if (payerExternalId === null) {
    return required && bearer !== CostBearer.INTERNAL
      ? failed(requiredIssue(FIELD))
      : { errors: [], warnings: [] };
  }
  if (bearer === CostBearer.INTERNAL) {
    return mismatch('INTERNAL has no payer');
  }
  const payerId = ctx.customerIds.get(payerExternalId);
  if (!payerId) {
    return failed({
      code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_CUSTOMER,
      message: `${FIELD} does not match an imported customer`,
      field: FIELD,
    });
  }
  if (bearer !== CostBearer.CUSTOMER) {
    return checkConfiguredPayer(bearer, payerId, order, ctx);
  }
  return payerId === order.payer_id
    ? { errors: [], warnings: [] }
    : mismatch('Differs from the bill-to customer of the order');
}

type NamedPayer = LinePayer & { cost_bearer: CostBearer };

/** Refuses a row whose file names another payer than ACP will bill. */
export function assertPayers(
  order: ImportedOrder,
  payers: NamedPayer[],
  ctx: PayerContext,
): void {
  for (const payer of payers) {
    const { errors } = checkPayer(
      {
        bearer: payer.cost_bearer,
        payerExternalId: payer.payer_customer_external_id,
        order,
        required: false,
      },
      ctx,
    );
    if (errors.length > 0) {
      throw new ImportRowDomainError(errors[0].code, errors[0].message);
    }
  }
}

/** The payer check of the preview, repeated because order or settings can have changed since. */
export async function assertPayersUnchanged(
  tx: PayerClient,
  input: Pick<ImportDryRunInput, 'tenantId' | 'sourceSystem'>,
  order: ImportedOrder,
  payers: NamedPayer[],
): Promise<void> {
  const named = payers.filter((payer) => payer.payer_customer_external_id);
  if (named.length === 0) return;
  const ctx = await loadPayerContext(
    tx,
    input,
    named.map((payer) => payer.payer_customer_external_id ?? ''),
  );
  assertPayers(order, named, ctx);
}
