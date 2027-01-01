import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  collectCustomerMissingFields,
  resolveBrandingSnapshot,
} from '../invoices/invoice-snapshot-v2.helpers.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import { assertDocumentTotalsWithinCap } from './workshop-document-total-cap.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateCustomerSendBlockers,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import {
  buildWorkshopEstimateSnapshot,
  buildWorkshopEstimateValidityWindow,
  type WorkshopEstimateSnapshot,
} from './workshop-estimate-snapshot.js';
import { buildEstimateSnapshotSelection } from './workshop-estimate-selection.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import { loadLatestWorkshopEstimateTyreReport } from './workshop-estimate-tyre-report.js';
import {
  findOrderInScope,
  loadAndLockOrderForWrite,
} from './workshop-estimate-order-access.js';
import type { OrderForEstimate } from './workshop-estimate-order.select.js';
import { printedServiceAdvisorName } from './workshop-service-advisor.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import { orderPayerRecordOf } from '../invoices/payer/order-payer.js';

export type BuiltEstimateSnapshot = {
  snapshot: WorkshopEstimateSnapshot;
  totals: ReturnType<typeof buildWorkshopEstimateTotals>;
  logo: WorkshopEstimateSnapshot['branding']['logo'];
  order: OrderForEstimate;
  customer: NonNullable<OrderForEstimate['customer']>;
  legalEntity: { id: string; name: string; phone: string | null };
  issuedAt: Date;
  validFrom: Date;
  validUntil: Date;
};

/**
 * Builds the customer-facing snapshot of a draft version. Send freezes it, and the draft preview renders it
 * without storing anything, so both show the same document, except that the preview marks incomplete customer data with placeholders
 * and shows lines without a price or with a fitment note, while send refuses both. `mode: 'send'` locks the order rows and
 * the logo; `mode: 'preview'` only reads.
 */
export async function buildEstimateSnapshotInTx(
  tx: Prisma.TransactionClient,
  params: {
    scope: EstimateScope;
    version: {
      version: number;
      estimate: { estimate_number: string; workshop_order_id: string };
    };
    mode: 'send' | 'preview';
    validUntilOverride?: Date | null;
  },
): Promise<BuiltEstimateSnapshot> {
  const { scope, version, mode } = params;
  const lock = mode === 'send';

  const order = lock
    ? await loadAndLockOrderForWrite(
        tx,
        scope,
        version.estimate.workshop_order_id,
      )
    : await findOrderInScope(tx, scope, version.estimate.workshop_order_id);
  const sourceLines = collectEstimateSourceLines(order.tasks);
  const sendBlockers = collectEstimateCustomerSendBlockers(sourceLines);
  // AUT-4774: the internal preview opens with these lines; only sending refuses them.
  if (sendBlockers.length > 0 && mode === 'send') {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_SEND_BLOCKED',
      message:
        'The estimate cannot be sent until every line has a price and fitment is checked.',
      blockers: sendBlockers,
    });
  }
  const pricing = await loadEstimatePricing(tx, scope.tenantId, scope.siteId);
  const lines = withTaskIds(
    buildWorkshopEstimateLines(sourceLines, pricing),
    order.tasks,
  );
  if (lines.length === 0) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_NO_LINES',
      message: 'The estimate needs at least one labor or parts line.',
    });
  }
  // Preview and send stop here, before a total can overflow the Decimal(10,2) columns (AUT-2495).
  assertDocumentTotalsWithinCap(buildWorkshopEstimateTotals(lines));
  // AUT-4588: the estimate is addressed to whoever approves it.
  const recipient = resolveEstimateRecipient(order);
  if (!recipient) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_REQUIRED',
      message: 'The workshop order needs a customer before sending.',
    });
  }
  const missingCustomer = collectCustomerMissingFields(recipient);
  if (missingCustomer.length > 0 && mode === 'send') {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_INCOMPLETE',
      message: 'Customer details are incomplete for the estimate.',
      customerId: recipient.id,
      missingFields: missingCustomer,
    });
  }

  const site = await tx.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: { legal_entity: true },
  });
  if (!site) {
    throw new NotFoundException('Workshop order site not found');
  }
  const legalEntity = site.legal_entity;
  const readiness = computeSellerReadiness(legalEntity);
  if (!readiness.isReady) {
    throw new UnprocessableEntityException({
      code: 'SELLER_IDENTITY_INCOMPLETE',
      message: 'Seller identity is incomplete for the estimate.',
      missingFields: readiness.missingFields,
    });
  }

  const issuedAt = new Date();
  const { validFrom, validUntil: defaultValidUntil } =
    buildWorkshopEstimateValidityWindow(issuedAt);
  const validUntil = params.validUntilOverride ?? defaultValidUntil;
  if (validUntil.getTime() <= validFrom.getTime()) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_VALID_UNTIL_INVALID',
      message: 'The estimate validity end must be after the issue time.',
    });
  }
  const branding = await resolveBrandingSnapshot(
    tx,
    scope.tenantId,
    legalEntity.id,
    issuedAt,
    { lockLogo: lock },
  );
  const totals = buildWorkshopEstimateTotals(lines);
  const tenantDefaultLocale = await loadTenantDefaultLocale(tx, scope.tenantId);
  const documentLocale = resolveCustomerDocumentLanguage(
    recipient,
    tenantDefaultLocale,
  );
  const tyreReport = await loadLatestWorkshopEstimateTyreReport(
    tx,
    scope,
    order.id,
  );
  // The internal draft preview never blocks on customer data: gaps show as placeholders next to the watermark.
  // Send and the customer PDF keep the 422 above, so a document with placeholders can never reach the customer.
  const snapshotCustomer =
    missingCustomer.length > 0
      ? withCustomerPlaceholders(recipient, missingCustomer, documentLocale)
      : recipient;
  const snapshot = buildWorkshopEstimateSnapshot({
    estimateNumber: version.estimate.estimate_number,
    version: version.version,
    issuedAt,
    validFrom,
    validUntil,
    freeOfCharge: true,
    seller: legalEntity,
    customer: snapshotCustomer,
    vehicle: {
      make: order.vehicle.make,
      model: order.vehicle.model,
      year: order.vehicle.year,
      vin: order.vehicle.vin,
      plate: order.vehicle.plate,
    },
    order: snapshotOrder(order, legalEntity),
    lines,
    selection: buildEstimateSnapshotSelection(
      order.tasks,
      lines,
      pricing.shopSupplies,
    ),
    totals,
    hidePartsDiscount:
      (orderPayerRecordOf(order) ?? recipient).show_parts_discount === false,
    branding,
    documentLocale,
    tyreReport,
  });

  return {
    snapshot,
    totals,
    logo: branding.logo,
    order,
    customer: recipient,
    legalEntity: {
      id: legalEntity.id,
      name: legalEntity.name,
      phone: legalEntity.phone,
    },
    issuedAt,
    validFrom,
    validUntil,
  };
}

/** The order facts on the estimate; the key of the advisor is absent when the name is not printed. */
function snapshotOrder(
  order: OrderForEstimate,
  legalEntity: { print_service_advisor: boolean },
): WorkshopEstimateSnapshot['order'] {
  const advisorName = printedServiceAdvisorName(
    legalEntity,
    order.service_advisor,
  );
  return {
    order_number: order.order_number,
    odometer: order.odometer,
    ...(advisorName ? { service_advisor: advisorName } : {}),
  };
}

/** Source line id to the task it belongs to, for the per-task choice (AUT-3886). */
function withTaskIds(
  lines: ReturnType<typeof buildWorkshopEstimateLines>,
  tasks: OrderForEstimate['tasks'],
) {
  const taskOfLine = new Map(
    tasks.flatMap((task) =>
      task.line_items.map((line) => [line.id, task.id] as const),
    ),
  );
  return lines.map((line) => {
    const taskId = taskOfLine.get(line.source_line_id);
    return taskId ? { ...line, task_id: taskId } : line;
  });
}

const PLACEHOLDER_FIELDS = [
  'company_name',
  'first_name',
  'last_name',
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
] as const;

function withCustomerPlaceholders<T extends Record<string, unknown>>(
  customer: T,
  missingFields: string[],
  documentLocale: string,
): T {
  const placeholder = documentLocale === 'en' ? '[missing]' : '[fehlt]';
  const filled: Record<string, unknown> = { ...customer };
  for (const field of PLACEHOLDER_FIELDS) {
    if (missingFields.includes(field)) filled[field] = placeholder;
  }
  return filled as T;
}
