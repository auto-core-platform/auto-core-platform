import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  SupplierReturnReason,
  SupplierReturnSource,
  SupplierReturnStatus,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { resolveCurrentUser } from '../../site/site.authorization.js';
import type {
  ApproveSupplierReturnDto,
  CreateSupplierReturnDto,
  CreditSupplierReturnDto,
  ResolveSupplierReturnDto,
  SupplierReturnDto,
  SupplierReturnLineInputDto,
  SupplierReturnListDto,
} from '../dto/supplier-return.dto.js';
import { acceptKeptOpenUnits } from './supplier-return-order-line.js';
import { lastReceivedDay } from './supplier-return-received-day.js';
import { returnInvalid, returnStateInvalid } from './supplier-return.errors.js';
import {
  loadReturn,
  RETURN_INCLUDE,
  toReturnDto,
  type ReturnRow,
} from './supplier-return.loader.js';
import {
  creditFor,
  heldQuantity,
  openShippedQuantity,
  statusAfterChange,
} from './supplier-return.rules.js';
import {
  SupplierReturnStockService,
  type StockScope,
} from './supplier-return-stock.service.js';
import {
  SupplierReturnWriterService,
  type NewReturnLine,
} from './supplier-return-writer.service.js';

import Decimal = Prisma.Decimal;

type Tx = Prisma.TransactionClient;
type ReturnLine = ReturnRow['lines'][number];

const PAGE_SIZE = 25;

/** AUT-3298: returns to suppliers: start, approve, settle. Shipping is in the dispatch service. */
@Injectable()
export class SupplierReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly stock: SupplierReturnStockService,
    private readonly writer: SupplierReturnWriterService,
    private readonly atp: AtpService,
  ) {}

  async list(openOnly: boolean, page = 1): Promise<SupplierReturnListDto> {
    const { tenantId, siteId } = await this.scope();
    const rows = await this.prisma.supplierReturn.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        ...(openOnly
          ? {
              status: {
                in: [SupplierReturnStatus.OPEN, SupplierReturnStatus.SENT],
              },
            }
          : {}),
      },
      include: RETURN_INCLUDE,
      // Open ones first (the enum lists them first), among them the return that has to leave soonest.
      orderBy: [
        { status: 'asc' },
        { return_deadline: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      skip: (page - 1) * PAGE_SIZE,
      // One more than shown tells whether another page follows.
      take: PAGE_SIZE + 1,
    });
    return {
      data: rows.slice(0, PAGE_SIZE).map((row) => toReturnDto(row)),
      meta: { page, hasMore: rows.length > PAGE_SIZE },
    };
  }

  async get(id: string): Promise<SupplierReturnDto> {
    return toReturnDto(await loadReturn(this.prisma, await this.scope(), id));
  }

  /** A return started from stock or for a part that failed after it was fitted. */
  async create(dto: CreateSupplierReturnDto): Promise<SupplierReturnDto> {
    const scope = await this.scope();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const id = await this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.findFirst({
        where: { id: dto.vendorId, tenant_id: scope.tenantId },
        select: { id: true },
      });
      if (!vendor) throw new NotFoundException('Vendor not found');
      const stocked = dto.source === SupplierReturnSource.STOCK;
      const lines: NewReturnLine[] = [];
      for (const input of dto.lines) {
        lines.push(
          ...(await this.newLines(tx, scope, dto.vendorId, input, stocked)),
        );
      }
      const workshopOrderId = await this.findWorkshopOrder(tx, scope, dto);
      const created = await this.writer.create(tx, {
        ...scope,
        vendorId: dto.vendorId,
        source: dto.source,
        workshopOrderId,
        note: dto.note,
        userId: user?.id,
        lines,
      });
      return created.id;
    });
    return this.get(id);
  }

  async approve(
    id: string,
    dto: ApproveSupplierReturnDto,
  ): Promise<SupplierReturnDto> {
    return this.change(id, async (tx, row) => {
      if (row.status !== SupplierReturnStatus.OPEN) throw returnStateInvalid();
      for (const approval of dto.lines) {
        const line = lineOf(row, approval.lineId);
        if (new Decimal(approval.approvedQuantity).gt(line.quantity)) {
          throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
        }
        await tx.supplierReturnLine.updateMany({
          where: { id: line.id, tenant_id: row.tenant_id },
          data: { approved_quantity: approval.approvedQuantity },
        });
      }
      await tx.supplierReturn.updateMany({
        where: { id, tenant_id: row.tenant_id },
        data: { approval_number: dto.approvalNumber?.trim() || null },
      });
    });
  }

  /** The complaint is withdrawn: held goods go back to their bin. */
  async cancel(id: string): Promise<SupplierReturnDto> {
    const scope = await this.scope();
    return this.change(id, async (tx, row) => {
      const untouched = row.lines.every(
        (line) =>
          line.shipped_quantity.isZero() &&
          line.restocked_quantity.isZero() &&
          line.scrapped_quantity.isZero(),
      );
      if (row.status !== SupplierReturnStatus.OPEN || !untouched) {
        throw returnStateInvalid();
      }
      await this.claim(tx, row, SupplierReturnStatus.CANCELLED);
      for (const line of row.lines) {
        await this.releaseLine(tx, scope, line);
      }
    });
  }

  /** The supplier refuses (or approved only part): back into stock or scrapped, with the reason. */
  async resolve(
    id: string,
    dto: ResolveSupplierReturnDto,
  ): Promise<SupplierReturnDto> {
    const scope = await this.scope();
    return this.change(id, async (tx, row) => {
      const reason = dto.reason.trim();
      const line = lineOf(row, dto.lineId);
      const shipped = dto.pool === 'SHIPPED';
      const quantity = new Decimal(dto.quantity);
      const restock = dto.disposition === 'RESTOCK';
      assertResolvable(row, line, { reason, shipped, quantity, restock });
      await tx.supplierReturnLine.updateMany({
        where: { id: line.id, tenant_id: row.tenant_id },
        data: {
          [restock ? 'restocked_quantity' : 'scrapped_quantity']: {
            increment: quantity,
          },
          ...(shipped ? { refused_quantity: { increment: quantity } } : {}),
          refusal_reason: reason,
        },
      });
      const binId = await this.bookResolution(tx, scope, row, line, {
        quantity,
        restock,
        shipped,
        reason,
      });
      if (restock) {
        await this.accept(tx, scope, line, quantity, binId);
      }
    });
  }

  /** Links the lines of one supplier credit note to the lines of this return. */
  async credit(
    id: string,
    dto: CreditSupplierReturnDto,
  ): Promise<SupplierReturnDto> {
    return this.change(id, async (tx, row) => {
      if (row.status !== SupplierReturnStatus.SENT) throw returnStateInvalid();
      const note = await tx.vendorCreditNote.findFirst({
        where: {
          id: dto.creditNoteId,
          tenant_id: row.tenant_id,
          vendor_id: row.vendor_id,
        },
        select: { id: true, total_amount: true },
      });
      if (!note) throw returnInvalid('SUPPLIER_RETURN_CREDIT_INVALID');
      const linked = await tx.supplierReturnCredit.aggregate({
        where: { tenant_id: row.tenant_id, vendor_credit_note_id: note.id },
        _sum: { credited_amount: true },
      });
      let total = linked._sum.credited_amount ?? new Decimal(0);
      const data = dto.lines.map((input) => {
        const line = lineOf(row, input.lineId);
        const open = openShippedQuantity(line);
        const quantity = new Decimal(input.quantity ?? open.toString());
        if (quantity.lte(0) || quantity.gt(open)) {
          throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
        }
        const credited = new Decimal(input.amount);
        const expected = creditFor(line, quantity) ?? credited;
        const reason = input.differenceReason?.trim() || null;
        if (!credited.eq(expected) && !reason) {
          throw returnInvalid('SUPPLIER_RETURN_REASON_REQUIRED');
        }
        total = total.add(credited);
        return {
          tenant_id: row.tenant_id,
          return_line_id: line.id,
          vendor_credit_note_id: note.id,
          quantity,
          expected_amount: expected,
          credited_amount: credited,
          difference_reason: reason,
        };
      });
      // The linked net amounts never exceed what the note is worth (gross).
      if (total.gt(note.total_amount)) {
        throw returnInvalid('SUPPLIER_RETURN_CREDIT_INVALID');
      }
      // One row per line and note: a second link of the same pair is refused by the unique key.
      await tx.supplierReturnCredit.createMany({ data });
    });
  }

  /** Settled without a credit note, e.g. the supplier delivers a replacement. */
  async closeLine(
    id: string,
    lineId: string,
    reason: string,
  ): Promise<SupplierReturnDto> {
    return this.change(id, async (tx, row) => {
      if (row.status !== SupplierReturnStatus.SENT) throw returnStateInvalid();
      if (!reason.trim()) {
        throw returnInvalid('SUPPLIER_RETURN_REASON_REQUIRED');
      }
      const line = lineOf(row, lineId);
      if (openShippedQuantity(line).isZero()) throw returnStateInvalid();
      await tx.supplierReturnLine.updateMany({
        where: { id: line.id, tenant_id: row.tenant_id },
        data: { closed_reason: reason.trim() },
      });
    });
  }

  /** Runs one change under the return's row lock and closes the return once every line is settled. */
  private async change(
    id: string,
    apply: (tx: Tx, row: ReturnRow) => Promise<void>,
  ): Promise<SupplierReturnDto> {
    const scope = await this.scope();
    await this.prisma.$transaction(async (tx) => {
      // The header write takes the row lock: a second change waits and then reads the new state.
      await tx.supplierReturn.updateMany({
        where: { id, tenant_id: scope.tenantId, site_id: scope.siteId },
        data: { updatedAt: new Date() },
      });
      await apply(tx, await loadReturn(tx, scope, id));
      const after = await loadReturn(tx, scope, id);
      const status = statusAfterChange(after.status, after.lines);
      if (status !== after.status) await this.claim(tx, after, status);
    });
    return this.get(id);
  }

  private async claim(
    tx: Tx,
    row: ReturnRow,
    status: SupplierReturnStatus,
  ): Promise<void> {
    await tx.supplierReturn.updateMany({
      where: { id: row.id, tenant_id: row.tenant_id },
      data: { status },
    });
  }

  private async releaseLine(
    tx: Tx,
    scope: StockScope,
    line: ReturnLine,
  ): Promise<void> {
    let binId: string | null = null;
    if (line.stocked && line.catalog_item_id) {
      binId = await this.stock.release(
        tx,
        scope,
        {
          itemId: line.catalog_item_id,
          quantity: line.quantity,
          unitCost: line.unit_cost,
        },
        line.source_location_id,
      );
    }
    await this.accept(tx, scope, line, line.quantity, binId);
  }

  /** Units back in a bin count as received after all, if they were kept open. */
  private async accept(
    tx: Tx,
    scope: StockScope,
    line: ReturnLine,
    quantity: Decimal,
    binId: string | null,
  ): Promise<void> {
    if (!line.catalog_item_id || !binId) return;
    await acceptKeptOpenUnits(tx, scope, line, quantity, {
      atp: this.atp,
      catalogItemId: line.catalog_item_id,
      locationId: binId,
    });
  }

  private async bookResolution(
    tx: Tx,
    scope: StockScope,
    row: ReturnRow,
    line: ReturnLine,
    how: {
      quantity: Decimal;
      restock: boolean;
      shipped: boolean;
      reason: string;
    },
  ): Promise<string | null> {
    if (!line.catalog_item_id) return null;
    const piece = {
      itemId: line.catalog_item_id,
      quantity: how.quantity,
      unitCost: line.unit_cost,
    };
    // Never booked (fitted or wrong part): only taking it into stock moves anything.
    if (how.shipped || !line.stocked) {
      // A scrapped shipment already left the stock.
      if (!how.restock) return null;
      return this.stock.takeBack(
        tx,
        scope,
        piece,
        line.source_location_id,
        row.return_number,
      );
    }
    if (how.restock) {
      return this.stock.release(tx, scope, piece, line.source_location_id);
    }
    await this.stock.scrap(tx, scope, piece, row.return_number, how.reason);
    return null;
  }

  /** Stock lines take free stock into the blocked location, one return line per source bin. */
  private async newLines(
    tx: Tx,
    scope: StockScope,
    vendorId: string,
    input: SupplierReturnLineInputDto,
    stocked: boolean,
  ): Promise<NewReturnLine[]> {
    const base = await this.namedLine(tx, scope, vendorId, input);
    const quantity = new Decimal(input.quantity);
    if (!stocked) return [{ ...base, quantity, stocked: false }];
    const itemId = base.catalogItemId;
    if (!itemId) throw returnInvalid('SUPPLIER_RETURN_STOCK_SHORT');
    const pieces = await this.stock.findFreeStock(tx, scope, itemId, quantity);
    const found = pieces.reduce(
      (sum, piece) => sum.add(piece.quantity),
      new Decimal(0),
    );
    if (found.lt(quantity)) {
      throw returnInvalid('SUPPLIER_RETURN_STOCK_SHORT');
    }
    for (const piece of pieces) {
      await this.stock.hold(
        tx,
        scope,
        { itemId, quantity: piece.quantity, unitCost: base.unitCost },
        piece.locationId,
      );
    }
    return pieces.map((piece) => ({
      ...base,
      quantity: piece.quantity,
      stocked: true,
      sourceLocationId: piece.locationId,
    }));
  }

  /** Number, text and price of a line: from the catalog item, else as typed. */
  private async namedLine(
    tx: Tx,
    scope: StockScope,
    vendorId: string,
    input: SupplierReturnLineInputDto,
  ) {
    const item = input.catalogItemId
      ? await this.catalogItem(tx, scope.tenantId, input.catalogItemId)
      : null;
    const { partNumber, description } = lineText(item, input);
    return {
      catalogItemId: item?.id,
      partNumber,
      description,
      reason: input.reason ?? SupplierReturnReason.NOT_NEEDED,
      unitCost: item
        ? await this.lastCost(tx, scope.tenantId, vendorId, item.id)
        : null,
      brandId: item?.brand_id,
      receivedDay: item
        ? await lastReceivedDay(tx, scope.tenantId, {
            vendorId,
            catalogItemId: item.id,
          })
        : null,
    };
  }

  private async catalogItem(tx: Tx, tenantId: string, id: string) {
    const item = await tx.catalogItem.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true, sku: true, name: true, brand_id: true },
    });
    if (!item) throw new NotFoundException('Catalog item not found');
    return item;
  }

  private async lastCost(
    tx: Tx,
    tenantId: string,
    vendorId: string,
    catalogItemId: string,
  ): Promise<Decimal | null> {
    const line = await tx.purchaseOrderItem.findFirst({
      where: {
        tenant_id: tenantId,
        catalog_item_id: catalogItemId,
        unit_cost: { not: null },
        purchase_order: { tenant_id: tenantId, vendor_id: vendorId },
      },
      orderBy: { createdAt: 'desc' },
      select: { unit_cost: true },
    });
    return line?.unit_cost ?? null;
  }

  private async findWorkshopOrder(
    tx: Tx,
    scope: StockScope,
    dto: CreateSupplierReturnDto,
  ): Promise<string | undefined> {
    const number = dto.workshopOrderNumber?.trim();
    if (!number) return undefined;
    const order = await tx.workshopOrder.findFirst({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        order_number: number,
      },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Workshop order not found');
    return order.id;
  }

  private async scope(): Promise<StockScope> {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
  }
}

/** The catalog's number and name; a part that is not stocked is described as typed. */
function lineText(
  item: { sku: string; name: string } | null,
  input: SupplierReturnLineInputDto,
): { partNumber: string | undefined; description: string } {
  const partNumber = item?.sku ?? (input.partNumber?.trim() || undefined);
  const description = input.description?.trim() || item?.name || partNumber;
  if (!description) {
    throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
  }
  return { partNumber, description };
}

function assertResolvable(
  row: ReturnRow,
  line: ReturnLine,
  how: {
    reason: string;
    shipped: boolean;
    quantity: Decimal;
    restock: boolean;
  },
): void {
  if (!how.reason) throw returnInvalid('SUPPLIER_RETURN_REASON_REQUIRED');
  const open =
    row.status === SupplierReturnStatus.OPEN ||
    row.status === SupplierReturnStatus.SENT;
  if (!open) throw returnStateInvalid();
  const available = how.shipped
    ? openShippedQuantity(line)
    : heldQuantity(line);
  if (how.quantity.gt(available)) {
    throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
  }
  // Without a catalog item there is nothing that could be booked into stock.
  if (how.restock && !line.catalog_item_id) {
    throw returnInvalid('SUPPLIER_RETURN_NOT_STOCKABLE');
  }
}

function lineOf(row: ReturnRow, lineId: string): ReturnLine {
  const line = row.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw returnStateInvalid();
  return line;
}
