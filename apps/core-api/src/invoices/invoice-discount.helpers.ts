import { linePriceFields } from '../parts-pricing/parts-pricing.load.js';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { reloadInvoiceForResponse } from './invoice-reload.helpers.js';
import {
  AuditLogAction,
  DiscountType,
  InvoiceStatus,
  InvoiceTaxCase,
  InvoiceTaxMode,
  PriceSource,
  Prisma,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { chunkedPromiseAll } from '../common/utils/promise.util.js';
import type {
  UpdateInvoiceDiscountLineDto,
  UpdateInvoiceDiscountsDto,
} from './dto/update-invoice-discounts.dto.js';
import { lockInvoiceRowForUpdate } from './invoice-snapshot-commit.service.js';
import {
  computeStandardInvoiceTotals,
  lineNetBeforeGlobalDiscount,
  type InvoiceBilledLineInput,
} from './invoice-snapshot-v2.js';
import {
  resolveTargetGrossDiscount,
  type TargetGrossDiscount,
} from './invoice-target-gross.js';

type ResolvedDiscount = {
  type: DiscountType | null;
  value: Prisma.Decimal | null;
  changed: boolean;
};

type ResolvedLineState = InvoiceBilledLineInput & {
  lineTotal: Prisma.Decimal;
  changed: boolean;
  coreValueNet?: Prisma.Decimal | null;
};

function isPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function invalidDiscount(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'INVOICE_DISCOUNT_INVALID',
    message,
  });
}

function preserveExistingDiscount(
  label: string,
  existingType: DiscountType | null,
  existingValue: Prisma.Decimal | null,
  maxFlatAmount: Prisma.Decimal,
): ResolvedDiscount {
  const preservedValue = existingValue
    ? new Prisma.Decimal(existingValue)
    : null;
  if (
    existingType === DiscountType.FLAT_AMOUNT &&
    preservedValue?.gt(maxFlatAmount)
  ) {
    throw invalidDiscount(
      `${label} flat discount cannot exceed the applicable net amount.`,
    );
  }
  return { type: existingType, value: preservedValue, changed: false };
}

function validateNewDiscount(
  label: string,
  discountType: DiscountType,
  discountValue: Prisma.Decimal | number | string,
  maxFlatAmount: Prisma.Decimal,
): ResolvedDiscount {
  const decimalValue = new Prisma.Decimal(discountValue).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP,
  );
  if (decimalValue.lte(0)) {
    throw invalidDiscount(`${label} discount value must be greater than zero.`);
  }
  if (discountType === DiscountType.PERCENTAGE && decimalValue.gt(100)) {
    throw invalidDiscount(`${label} percentage discount cannot exceed 100.`);
  }
  if (
    discountType === DiscountType.FLAT_AMOUNT &&
    decimalValue.gt(maxFlatAmount)
  ) {
    throw invalidDiscount(
      `${label} flat discount cannot exceed the applicable net amount.`,
    );
  }
  return { type: discountType, value: decimalValue, changed: true };
}

export function resolvePatchedDiscount(
  label: string,
  discountType: DiscountType | null | undefined,
  discountValue: Prisma.Decimal | number | string | null | undefined,
  existingType: DiscountType | null,
  existingValue: Prisma.Decimal | null,
  maxFlatAmount: Prisma.Decimal,
): ResolvedDiscount {
  if (discountType === undefined && discountValue === undefined) {
    return preserveExistingDiscount(
      label,
      existingType,
      existingValue,
      maxFlatAmount,
    );
  }
  if (discountType === null && discountValue === null) {
    return { type: null, value: null, changed: true };
  }
  if (!isPresent(discountType) || !isPresent(discountValue)) {
    throw invalidDiscount(`${label} discount requires both type and value.`);
  }
  return validateNewDiscount(label, discountType, discountValue, maxFlatAmount);
}

function resolveLineStates(
  items: Array<{
    id: string;
    quantity: Prisma.Decimal;
    unit_price: Prisma.Decimal;
    gross_unit_price?: Prisma.Decimal | null;
    tax_rate: Prisma.Decimal;
    line_discount_type: DiscountType | null;
    line_discount_value: Prisma.Decimal | null;
    core_value_net?: Prisma.Decimal | null;
  }>,
  lineUpdates: UpdateInvoiceDiscountLineDto[],
): ResolvedLineState[] {
  const updatesById = new Map<string, UpdateInvoiceDiscountLineDto>();
  for (const update of lineUpdates) {
    if (updatesById.has(update.id)) {
      throw invalidDiscount('Duplicate line item id in discount update.');
    }
    updatesById.set(update.id, update);
  }

  for (const lineId of updatesById.keys()) {
    if (!items.some((item) => item.id === lineId)) {
      throw new UnprocessableEntityException({
        code: 'INVOICE_DISCOUNT_LINE_NOT_FOUND',
        message: 'Discount line item does not belong to this invoice.',
      });
    }
  }

  return items.map((item, index) => {
    const quantity = new Prisma.Decimal(item.quantity);
    const unitPrice = new Prisma.Decimal(item.unit_price);
    const taxRate = new Prisma.Decimal(item.tax_rate);
    const grossLine = quantity.mul(unitPrice);
    const patch = updatesById.get(item.id);
    const existingValue = item.line_discount_value
      ? new Prisma.Decimal(item.line_discount_value)
      : null;

    const resolved = patch
      ? resolvePatchedDiscount(
          `Line item ${index + 1}`,
          patch.discountType,
          patch.discountValue,
          item.line_discount_type,
          existingValue,
          grossLine,
        )
      : {
          type: item.line_discount_type,
          value: existingValue,
          changed: false,
        };

    const lineTotal = lineNetBeforeGlobalDiscount({
      quantity,
      unitPrice,
      lineDiscountType: resolved.type,
      lineDiscountValue: resolved.value,
    }).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    // AUT-4378: a deduction line is below zero by itself; it takes no discount.
    if (lineTotal.lt(0) && !(grossLine.lt(0) && resolved.type === null)) {
      throw invalidDiscount(`Line item ${index + 1} total cannot be negative.`);
    }

    return {
      id: item.id,
      quantity,
      unitPrice,
      grossUnitPrice: item.gross_unit_price,
      taxRate,
      lineDiscountType: resolved.type,
      lineDiscountValue: resolved.value,
      coreValueNet:
        item.core_value_net == null
          ? null
          : new Prisma.Decimal(item.core_value_net),
      lineTotal,
      changed: resolved.changed,
    };
  });
}

type StoredLineDiscount = {
  price_source?: PriceSource | null;
  discount_overridden?: boolean;
  workshop_task_line_item_id?: string | null;
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
};

function sameDiscount(item: StoredLineDiscount, line: ResolvedLineState) {
  return (
    (item.line_discount_type ?? null) === (line.lineDiscountType ?? null) &&
    new Prisma.Decimal(item.line_discount_value ?? 0).equals(
      line.lineDiscountValue ?? 0,
    )
  );
}

/** The order's discount, kept once; only a workshop draft is compared with its order again. */
function replacedOrderDiscount(item: StoredLineDiscount) {
  if (item.discount_overridden || !item.workshop_task_line_item_id) return {};
  return {
    discount_overridden: true,
    order_discount_type: item.line_discount_type,
    order_discount_value: item.line_discount_value,
  };
}

/** AUT-4354: a discount the user really changes is the draft's own, and a group-priced line becomes manual. */
function editedDiscountFields(
  item: StoredLineDiscount,
  line: ResolvedLineState,
) {
  if (sameDiscount(item, line)) return {};
  return {
    ...replacedOrderDiscount(item),
    ...(item.price_source ? linePriceFields() : {}),
  };
}

/** AUT-4064: the invoice discount as given, or the one that leads to the agreed final price. */
function resolveGlobalDiscount(
  dto: UpdateInvoiceDiscountsDto,
  invoice: {
    tax_case?: InvoiceTaxCase;
    global_discount_type: DiscountType | null;
    global_discount_value: Prisma.Decimal | null;
    global_discount_target_gross?: Prisma.Decimal | null;
  },
  lines: ResolvedLineState[],
): TargetGrossDiscount {
  if (dto.targetGross === undefined || dto.targetGross === null) {
    const patched = resolvePatchedDiscount(
      'Global',
      dto.globalDiscountType,
      dto.globalDiscountValue,
      invoice.global_discount_type,
      invoice.global_discount_value,
      lines.reduce(
        (sum, line) => sum.add(line.lineTotal),
        new Prisma.Decimal(0),
      ),
    );
    const agreedGross = patched.changed
      ? null
      : (invoice.global_discount_target_gross ?? null);
    return { type: patched.type, value: patched.value, agreedGross };
  }
  if (
    dto.globalDiscountType !== undefined ||
    dto.globalDiscountValue !== undefined
  ) {
    throw invalidDiscount('Give either a global discount or a final price.');
  }
  // A tax-free invoice drops the VAT when issued: a final price with VAT would not hold.
  if (invoice.tax_case && invoice.tax_case !== InvoiceTaxCase.DOMESTIC) {
    throw invalidDiscount('A final price needs a domestic invoice.');
  }
  return resolveTargetGrossDiscount(lines, dto.targetGross);
}

function sameAmount(a?: Prisma.Decimal | null, b?: Prisma.Decimal | null) {
  return a && b ? new Prisma.Decimal(a).equals(b) : !a && !b;
}

/** AUT-4829: a discount the user really changes is no longer the one of the credited invoice. */
function clearedDiscountSource(
  invoice: {
    discount_source_invoice_id?: string | null;
    global_discount_type: DiscountType | null;
    global_discount_value: Prisma.Decimal | null;
    global_discount_target_gross?: Prisma.Decimal | null;
  },
  discount: TargetGrossDiscount,
) {
  const unchanged =
    invoice.global_discount_type === discount.type &&
    sameAmount(invoice.global_discount_value, discount.value) &&
    sameAmount(invoice.global_discount_target_gross, discount.agreedGross);
  return invoice.discount_source_invoice_id && !unchanged
    ? { discount_source_invoice_id: null }
    : {};
}

export async function executeUpdateInvoiceDiscounts(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    invoiceId: string;
    dto: UpdateInvoiceDiscountsDto;
    auditService: AuditService;
    tenantContext: TenantContextService;
  },
) {
  const { tenantId, siteId, invoiceId, dto, auditService, tenantContext } =
    params;

  await lockInvoiceRowForUpdate(tx, tenantId, invoiceId);

  const invoice = await tx.invoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId, site_id: siteId },
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      customer: true,
      vehicle: true,
      workshop_order: true,
    },
  });
  if (!invoice) {
    throw new NotFoundException('Invoice not found');
  }

  if (invoice.status !== InvoiceStatus.DRAFT) {
    throw new ConflictException({
      code: 'INVOICE_NOT_DRAFT',
      message: 'Discounts can only be updated on DRAFT invoices.',
    });
  }

  if (invoice.tax_mode !== InvoiceTaxMode.STANDARD) {
    throw invalidDiscount(
      'Discounts are only supported on STANDARD tax-mode invoices.',
    );
  }

  const resolvedLines = resolveLineStates(invoice.items, dto.lineItems ?? []);
  const resolvedGlobal = resolveGlobalDiscount(dto, invoice, resolvedLines);

  const totals = computeStandardInvoiceTotals(
    resolvedLines,
    resolvedGlobal.type,
    resolvedGlobal.value,
    resolvedGlobal.agreedGross,
  );

  if (
    totals.totalNet.lt(0) ||
    totals.totalTax.lt(0) ||
    totals.totalGross.lt(0)
  ) {
    throw invalidDiscount('Invoice totals cannot be negative.');
  }

  const updatedHeader = await tx.invoice.updateMany({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      status: InvoiceStatus.DRAFT,
    },
    data: {
      global_discount_type: resolvedGlobal.type,
      global_discount_value: resolvedGlobal.value,
      global_discount_target_gross: resolvedGlobal.agreedGross,
      total_net: totals.totalNet,
      total_tax: totals.totalTax,
      total_gross: totals.totalGross,
      ...clearedDiscountSource(invoice, resolvedGlobal),
    },
  });
  if (updatedHeader.count !== 1) {
    throw new ConflictException({
      code: 'INVOICE_NOT_DRAFT',
      message: 'Discounts can only be updated on DRAFT invoices.',
    });
  }

  const changedLines = resolvedLines.filter((line) => line.changed);
  const stored = new Map(invoice.items.map((item) => [item.id, item]));
  if (changedLines.length > 0) {
    await chunkedPromiseAll(
      changedLines,
      async (line) => {
        const updatedLine = await tx.invoiceItem.updateMany({
          where: { id: line.id, invoice_id: invoiceId, tenant_id: tenantId },
          data: {
            line_discount_type: line.lineDiscountType,
            line_discount_value: line.lineDiscountValue,
            line_total: line.lineTotal,
            ...editedDiscountFields(stored.get(line.id)!, line),
          },
        });
        if (updatedLine.count !== 1) {
          throw new UnprocessableEntityException({
            code: 'INVOICE_DISCOUNT_LINE_NOT_FOUND',
            message: 'Discount line item does not belong to this invoice.',
          });
        }
      },
      10,
    );
  }

  await auditService.recordTenantMutation(
    {
      entityType: 'Invoice',
      entityId: invoiceId,
      action: AuditLogAction.UPDATE,
      actorUserId: tenantContext.getAuthenticatedUser()?.userId ?? null,
      before: {
        global_discount_type: invoice.global_discount_type,
        global_discount_value:
          invoice.global_discount_value?.toFixed(2) ?? null,
        global_discount_target_gross:
          invoice.global_discount_target_gross?.toFixed(2) ?? null,
        line_items: invoice.items.map((item) => ({
          id: item.id,
          line_discount_type: item.line_discount_type,
          line_discount_value: item.line_discount_value?.toFixed(2) ?? null,
        })),
      },
      after: {
        global_discount_type: resolvedGlobal.type,
        global_discount_value: resolvedGlobal.value?.toFixed(2) ?? null,
        global_discount_target_gross:
          resolvedGlobal.agreedGross?.toFixed(2) ?? null,
        line_items: resolvedLines.map((line) => ({
          id: line.id,
          line_discount_type: line.lineDiscountType,
          line_discount_value: line.lineDiscountValue?.toFixed(2) ?? null,
        })),
      },
    },
    tx,
  );

  return reloadInvoiceForResponse(tx, {
    id: invoiceId,
    tenant_id: tenantId,
    site_id: siteId,
  });
}
