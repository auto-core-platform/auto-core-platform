import type { Prisma } from '@prisma/client';
import {
  deadlineState,
  expectedCredit,
  heldQuantity,
  openShippedQuantity,
  lineSettled,
} from './supplier-return.rules.js';
import { viennaIsoDay } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { returnNotFound } from './supplier-return.errors.js';
import type { SupplierReturnDto } from '../dto/supplier-return.dto.js';
import type { StockScope } from './supplier-return-stock.service.js';

type Db = Prisma.TransactionClient;

export const RETURN_INCLUDE = {
  vendor: { select: { name: true, email: true, extra_addresses: true } },
  lines: {
    orderBy: { line_no: 'asc' },
    include: {
      credits: {
        orderBy: { createdAt: 'asc' },
        include: { vendor_credit_note: { select: { credit_number: true } } },
      },
    },
  },
} satisfies Prisma.SupplierReturnInclude;

export type ReturnRow = Prisma.SupplierReturnGetPayload<{
  include: typeof RETURN_INCLUDE;
}>;

export async function loadReturn(
  db: Db,
  { tenantId, siteId }: StockScope,
  id: string,
): Promise<ReturnRow> {
  const row = await db.supplierReturn.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: RETURN_INCLUDE,
  });
  if (!row) throw returnNotFound();
  return row;
}

export function toReturnDto(
  row: ReturnRow,
  now: Date = new Date(),
): SupplierReturnDto {
  const amounts = row.lines.map((line) => expectedCredit(row.status, line));
  const known = amounts.every((amount) => amount !== null);
  return {
    id: row.id,
    returnNumber: row.return_number,
    status: row.status,
    source: row.source,
    vendorId: row.vendor_id,
    vendorName: row.vendor.name,
    vendorEmail: row.vendor.email,
    purchaseOrderId: row.purchase_order_id,
    approvalNumber: row.approval_number,
    note: row.note,
    sentAt: row.sent_at?.toISOString() ?? null,
    sentVia: row.sent_via,
    portalReference: row.portal_reference,
    returnDeadline: row.return_deadline?.toISOString().slice(0, 10) ?? null,
    deadlineState: deadlineState(
      row.status,
      row.return_deadline,
      viennaIsoDay(now),
    ),
    createdAt: row.createdAt.toISOString(),
    expectedAmount: known
      ? amounts.reduce((sum, amount) => sum + (amount?.toNumber() ?? 0), 0)
      : null,
    creditedAmount: row.lines.reduce(
      (sum, line) =>
        line.credits.reduce(
          (total, credit) => total + credit.credited_amount.toNumber(),
          sum,
        ),
      0,
    ),
    lines: row.lines.map((line, index) => ({
      id: line.id,
      partNumber: line.part_number,
      description: line.description,
      reason: line.reason,
      quantity: line.quantity.toNumber(),
      approvedQuantity: line.approved_quantity?.toNumber() ?? null,
      shippedQuantity: line.shipped_quantity.toNumber(),
      heldQuantity: heldQuantity(line).toNumber(),
      openShippedQuantity: openShippedQuantity(line).toNumber(),
      restockedQuantity: line.restocked_quantity.toNumber(),
      scrappedQuantity: line.scrapped_quantity.toNumber(),
      restockable: line.catalog_item_id !== null,
      unitCost: line.unit_cost?.toNumber() ?? null,
      deductionPercent: line.deduction_percent.toNumber(),
      expectedAmount: amounts[index]?.toNumber() ?? null,
      settled: lineSettled(line),
      refusalReason: line.refusal_reason,
      closedReason: line.closed_reason,
      credits: line.credits.map((credit) => ({
        creditNumber: credit.vendor_credit_note.credit_number,
        quantity: credit.quantity.toNumber(),
        expectedAmount: credit.expected_amount.toNumber(),
        creditedAmount: credit.credited_amount.toNumber(),
        differenceReason: credit.difference_reason,
      })),
    })),
  };
}
