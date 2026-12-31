import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { loadSalesOrderCreditExcess } from '../../../customer/credit-limit/credit-limit-check.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { NOT_YET_ISSUED } from '../../../sales/counter-parts/counter-parts.helpers.js';
import { SalesPickService } from '../../../sales/sales-order/sales-pick.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { orderRefusal } from './order-errors.js';
import { findLine, type LineReference } from './order-line.js';
import {
  ScannerOrderReadService,
  type ResolvedOrder,
} from './order-read.service.js';
import type { OrderLineView, OrderView } from './order-view.js';

import Decimal = Prisma.Decimal;

/** The refusal of a pick service error: the scanner shows a rule, not a stack. */
function asRefusal(
  error: unknown,
  short: 'SALES_SHORT' | 'DELIVER_ALL_SHORT' = 'SALES_SHORT',
): unknown {
  if (
    !(error instanceof UnprocessableEntityException) &&
    !(error instanceof ConflictException)
  ) {
    return error;
  }
  const body = error.getResponse() as { code?: string };
  switch (body.code) {
    case 'SALES_PICK_INSUFFICIENT_AVAILABLE':
      return orderRefusal(short);
    case 'SALES_PICK_EXCEEDS_LINE':
      return orderRefusal('OVER_ISSUE');
    case 'SALES_ORDER_CANCELLED':
      return orderRefusal('SALES_CANCELLED');
    case 'SALES_ORDER_ALREADY_DELIVERED':
      return orderRefusal('SALES_DELIVERED');
    case 'SALES_PICK_ORDER_CLOSED':
      return orderRefusal('SALES_INVOICED');
    default:
      return error;
  }
}

/**
 * Write side of the customer order operations for sales orders (ADR-0044 section 10). Picking is
 * `SalesPickService`, the service the web app uses: this class turns the scanner's absolute totals into its
 * transaction and moves the order's status. It never invoices and never posts a sale.
 */
@Injectable()
export class ScannerSalesOrderWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: ScannerOrderReadService,
    private readonly picks: SalesPickService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** `CONFIRMED → IN_PROGRESS`, guarded: any other status stays as it is. */
  async init(order: ResolvedOrder): Promise<void> {
    await this.prisma.salesOrder.updateMany({
      where: { id: order.id, status: 'CONFIRMED', ...NOT_YET_ISSUED },
      data: { status: 'IN_PROGRESS' },
    });
  }

  /**
   * `IN_PROGRESS → COMPLETED` when every line is fully picked; otherwise the order stays in progress. Above the
   * credit limit of the payer it is refused and stays in progress: the web app asks for the reason (AUT-4520).
   */
  async finish(order: ResolvedOrder, target: ScannerSiteTarget): Promise<void> {
    const view = await this.read.load(order, target);
    if (view.lines.every((line) => line.actual.gte(line.target))) {
      const tenantId = await this.tenantContext.getTenantId();
      await this.prisma.$transaction(async (tx) => {
        const completed = await tx.salesOrder.updateMany({
          where: {
            id: order.id,
            tenant_id: tenantId,
            status: 'IN_PROGRESS',
            ...NOT_YET_ISSUED,
          },
          data: { status: 'COMPLETED' },
        });
        if (
          completed.count > 0 &&
          (await loadSalesOrderCreditExcess(tx, tenantId, order.id))
        ) {
          throw orderRefusal('CREDIT_LIMIT');
        }
      });
    }
  }

  /** Sets one line to the absolute picked total the scanner sends; a lower total releases the difference. */
  async updateLine(
    order: ResolvedOrder,
    line: LineReference,
    quantities: { target: Decimal; actual: Decimal },
    target: ScannerSiteTarget,
  ): Promise<{ view: OrderView; line: OrderLineView }> {
    const view = await this.read.load(order, target);
    const current = findLine(view, line);
    if (!quantities.target.eq(current.target)) {
      throw orderRefusal('TARGET_CHANGED');
    }
    if (quantities.actual.gt(current.target)) {
      throw orderRefusal('OVER_ISSUE');
    }
    if (!quantities.actual.eq(current.actual)) {
      await this.setTotals(order, new Map([[current.id, quantities.actual]]));
    }
    const after = await this.read.load(order, target);
    return { view: after, line: findLine(after, { lineId: current.id }) };
  }

  /** Picks every open line to its target in one transaction: all or nothing. */
  async deliverAll(
    order: ResolvedOrder,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const view = await this.read.load(order, target);
    const totals = new Map(
      view.lines
        .filter((line) => line.actual.lt(line.target))
        .map((line) => [line.id, line.target] as const),
    );
    if (totals.size === 0) {
      return;
    }
    await this.setTotals(order, totals, 'DELIVER_ALL_SHORT');
  }

  private async setTotals(
    order: ResolvedOrder,
    totals: ReadonlyMap<string, Decimal>,
    short: 'SALES_SHORT' | 'DELIVER_ALL_SHORT' = 'SALES_SHORT',
  ): Promise<void> {
    try {
      await this.picks.setPickedTotals(order.id, totals);
    } catch (error) {
      throw asRefusal(error, short);
    }
  }
}
