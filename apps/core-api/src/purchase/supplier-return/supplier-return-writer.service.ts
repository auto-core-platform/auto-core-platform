import { Injectable } from '@nestjs/common';
import {
  Prisma,
  SupplierReturnReason,
  SupplierReturnSource,
} from '@prisma/client';
import { viennaIsoDay } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { nextReturnNumber } from './supplier-return-number.js';
import { returnDeadline, ruleFor } from './supplier-return.rules.js';

import Decimal = Prisma.Decimal;

type Tx = Prisma.TransactionClient;

export interface NewReturnLine {
  catalogItemId?: string;
  purchaseOrderItemId?: string;
  partNumber?: string;
  description: string;
  reason: SupplierReturnReason;
  quantity: Decimal;
  unitCost?: Decimal | null;
  brandId?: number | null;
  /** The goods are held in the blocked location. */
  stocked: boolean;
  sourceLocationId?: string | null;
  uncountedQuantity?: Decimal;
  /** The day the goods came in; the return window counts from it. Unknown: no deadline. */
  receivedDay?: string | null;
}

export interface NewReturn {
  tenantId: string;
  siteId: string;
  vendorId: string;
  source: SupplierReturnSource;
  purchaseOrderId?: string;
  purchaseReceiptId?: string;
  workshopOrderId?: string;
  note?: string;
  userId?: string | null;
  lines: NewReturnLine[];
}

/** Writes one return with number, deduction and deadline from the supplier's rules; stock is the caller's job. */
@Injectable()
export class SupplierReturnWriterService {
  async create(
    tx: Tx,
    input: NewReturn,
  ): Promise<{ id: string; number: string }> {
    const rules = await tx.supplierReturnRule.findMany({
      where: { tenant_id: input.tenantId, vendor_id: input.vendorId },
      select: { brand_id: true, return_days: true, deduction_percent: true },
    });
    const today = viennaIsoDay(new Date());
    const number = await nextReturnNumber(
      tx,
      input.tenantId,
      Number(today.slice(0, 4)),
    );
    const created = await tx.supplierReturn.create({
      data: {
        tenant_id: input.tenantId,
        site_id: input.siteId,
        vendor_id: input.vendorId,
        return_number: number,
        source: input.source,
        purchase_order_id: input.purchaseOrderId,
        purchase_receipt_id: input.purchaseReceiptId,
        workshop_order_id: input.workshopOrderId,
        note: input.note?.trim() || null,
        created_by_user_id: input.userId ?? null,
        return_deadline: returnDeadline(
          rules,
          input.lines.map((line) => ({
            brandId: line.brandId ?? null,
            receivedDay: line.receivedDay ?? null,
          })),
        ),
      },
      select: { id: true },
    });
    await tx.supplierReturnLine.createMany({
      data: input.lines.map((line, index) => ({
        tenant_id: input.tenantId,
        return_id: created.id,
        line_no: index,
        catalog_item_id: line.catalogItemId,
        purchase_order_item_id: line.purchaseOrderItemId,
        part_number: line.partNumber,
        description: line.description,
        reason: line.reason,
        quantity: line.quantity,
        unit_cost: line.unitCost ?? null,
        deduction_percent: ruleFor(rules, line.brandId)?.deduction_percent ?? 0,
        stocked: line.stocked,
        source_location_id: line.sourceLocationId ?? null,
        uncounted_quantity: line.uncountedQuantity ?? 0,
      })),
    });
    return { id: created.id, number };
  }
}
