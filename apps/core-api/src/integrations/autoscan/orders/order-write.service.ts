import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BadRequestError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { WorkshopPickPartsService } from '../../../workshop/workshop-pick-parts.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { orderRefusal } from './order-errors.js';
import {
  ScannerOrderReadService,
  type ResolvedOrder,
} from './order-read.service.js';
import type { OrderLineView, OrderView } from './order-view.js';

import Decimal = Prisma.Decimal;

/** Statuses of a workshop order that keep its tote occupied. */
const OPEN_ORDER_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] as const;

export type LineReference = {
  lineId?: string;
  number?: string;
  jobNumber?: string;
};

/**
 * Write side of the customer order operations for workshop orders (ADR-0044 section 10). Issuing is
 * `WorkshopPickPartsService`, the service the web pick drawer calls, so the scanner holds no pick rule: this
 * class only chooses the order, line and tote and refuses what the contract does not allow. It never consumes
 * or invoices.
 */
@Injectable()
export class ScannerOrderWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: ScannerOrderReadService,
    private readonly picks: WorkshopPickPartsService,
  ) {}

  /** Raises one line to the absolute issued total the scanner sends. */
  async updateLine(
    order: ResolvedOrder,
    line: LineReference,
    quantities: { target: Decimal; actual: Decimal },
    target: ScannerSiteTarget,
  ): Promise<{ view: OrderView; line: OrderLineView }> {
    const view = await this.read.load(order.id, target);
    const current = findLine(view, line);
    if (!quantities.target.eq(current.target)) {
      throw orderRefusal('TARGET_CHANGED');
    }
    if (quantities.actual.lt(current.actual)) {
      throw orderRefusal('RETURN_VIA_RELEASE');
    }
    if (quantities.actual.gt(current.target)) {
      throw orderRefusal('OVER_ISSUE');
    }
    const missing = quantities.actual.sub(current.actual);
    if (missing.gt(0)) {
      if (current.issuable.lt(missing)) {
        throw orderRefusal('NOT_ISSUABLE');
      }
      await this.issue(
        view,
        new Map([[current.id, quantities.actual]]),
        target,
      );
    }
    const after = await this.read.load(order.id, target);
    return { view: after, line: findLine(after, { lineId: current.id }) };
  }

  /** Issues every open line to its target in one transaction: all or nothing. */
  async deliverAll(
    order: ResolvedOrder,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const view = await this.read.load(order.id, target);
    const totals = new Map<string, Decimal>();
    for (const line of view.lines) {
      const missing = line.target.sub(line.actual);
      if (missing.gt(0)) {
        if (line.issuable.lt(missing)) {
          throw orderRefusal('DELIVER_ALL_SHORT');
        }
        totals.set(line.id, line.target);
      }
    }
    if (totals.size > 0) {
      await this.issue(view, totals, target);
    }
  }

  /** The existing pick service with the order's tote; the totals are turned into deltas under its locks. */
  private async issue(
    view: OrderView,
    totals: ReadonlyMap<string, Decimal>,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const toteId =
      view.stagingLocationId ?? (await this.freeTote(target.siteId));
    await this.picks.pickPartsToTotals(view.id, toteId, totals);
  }

  /**
   * The workshop tote of an order without one: the free staging tote with the lowest code in the site. The pick
   * service then sets it on the order, as it does for a drawer pick.
   */
  private async freeTote(siteId: string): Promise<string> {
    const taken = await this.prisma.workshopOrder.findMany({
      where: {
        site_id: siteId,
        staging_location_id: { not: null },
        status: { in: [...OPEN_ORDER_STATUSES] },
      },
      select: { staging_location_id: true },
    });
    const tote = await this.prisma.storageLocation.findFirst({
      where: {
        site_id: siteId,
        type: 'staging_tote',
        deletedAt: null,
        id: {
          notIn: taken.flatMap((o) =>
            o.staging_location_id ? [o.staging_location_id] : [],
          ),
        },
      },
      orderBy: { code: 'asc' },
      select: { id: true },
    });
    if (!tote) {
      throw orderRefusal('NO_TOTE');
    }
    return tote.id;
  }
}

/** The line a request names: by its `Id`, else by article `Number` (and `JobNumber` when the article repeats). */
export function findLine(view: OrderView, ref: LineReference): OrderLineView {
  if (ref.lineId) {
    const byId = view.lines.find((line) => line.id === ref.lineId);
    if (!byId) {
      throw new NotFoundError('Line item not found');
    }
    return byId;
  }
  if (!ref.number) {
    throw new BadRequestError('Line item Id or Number is required');
  }
  const matches = view.lines.filter(
    (line) =>
      line.sku === ref.number &&
      (!ref.jobNumber || line.jobId === ref.jobNumber),
  );
  if (matches.length === 0) {
    throw new NotFoundError('Line item not found');
  }
  if (matches.length > 1) {
    throw new BadRequestError('Line item is ambiguous');
  }
  return matches[0];
}
