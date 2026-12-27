import { AtpService } from '../inventory/atp.service.js';
import {
  assertOrderLineSumWithinCapAfterAdd,
  toCapAmounts,
} from './workshop-line-total-cap.js';
import { lockReservationRows } from './workshop-task.helpers.js';
import { reserveNewPartLines } from './workshop-line-reservation.helpers.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { isRetryableTransactionError } from '../common/prisma/is-retryable-transaction-error.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  expandPackageItems,
  type PackageLineData,
} from '../labor/package/labor-package-expand.js';
import { orderPartPriceColumns } from './workshop-line-pricing.js';
import { LABOR_PACKAGE_ERROR_CODES } from '../labor/package/labor-package.validation.js';
import { siteBusinessDay } from '../labor/package/labor-package-business-day.js';
import { selectPackageVersion } from '../labor/package/labor-package-version.select.js';
import { loadVehicleMakeKey } from '../vehicle/vehicle-make-brand.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AddWorkshopTaskPackageResponseDto } from './dto/add-workshop-task-package.dto.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import { assertNewLineNotBilled } from './workshop-billed-lines.js';
import { proposeCoreLines } from './workshop-core-lines.js';

const MAX_ATTEMPTS = 2;

/** Adds the lines of a labor package (version valid for the vehicle today) to a task. */
/** A package part without its own price takes the customer's price (AUT-4354). */
async function packagePartPrice(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteId: string;
    orderId: string;
    taskId: string;
  },
  line: PackageLineData,
) {
  return line.type === WorkshopLineItemType.PART &&
    line.catalog_item_id &&
    !line.price_source
    ? orderPartPriceColumns(tx, scope, line.catalog_item_id)
    : {};
}

@Injectable()
export class WorkshopPackageLineService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AtpService) private readonly atp: AtpService,
  ) {}

  async addPackage(
    orderId: string,
    taskId: string,
    packageId: string,
  ): Promise<AddWorkshopTaskPackageResponseDto> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Adding a labor package');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const result = await this.runWithRetry(() =>
      this.prisma.$transaction(
        (tx) =>
          this.insert(tx, { tenantId, siteId, orderId, taskId, packageId }),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      tenantId,
      orderId,
    );
    return result;
  }

  private async runWithRetry<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        if (!isRetryableTransactionError(error)) {
          throw error;
        }
        if (attempt >= MAX_ATTEMPTS) {
          throw new ConflictException(
            'Package conflicted with another request; please retry',
          );
        }
      }
    }
  }

  private async insert(
    tx: Prisma.TransactionClient,
    ctx: {
      tenantId: string;
      siteId: string;
      orderId: string;
      taskId: string;
      packageId: string;
    },
  ): Promise<AddWorkshopTaskPackageResponseDto> {
    const { tenantId, siteId, orderId, taskId, packageId } = ctx;
    const task = await tx.workshopTask.findFirst({
      where: {
        id: taskId,
        tenant_id: tenantId,
        workshop_order_id: orderId,
        workshop_order: { site_id: siteId },
      },
      select: {
        line_items_version: true,
        workshop_order: {
          select: {
            status: true,
            purpose: true,
            vehicle: {
              select: {
                make: true,
                model: true,
                year: true,
                make_brand_id: true,
              },
            },
          },
        },
      },
    });
    if (!task) {
      throw new NotFoundException(`Workshop task ${taskId} was not found`);
    }
    assertOrderEditable(task.workshop_order);

    const pkg = await tx.laborPackage.findFirst({
      where: { id: packageId, tenant_id: tenantId, is_active: true },
      include: {
        versions: {
          include: {
            items: {
              include: { labor_operation: true, catalog_item: true },
            },
          },
        },
      },
    });
    if (!pkg) {
      throw new NotFoundException(`Labor package ${packageId} not found`);
    }
    const vehicle = task.workshop_order.vehicle;
    const businessDay = await siteBusinessDay(tx, tenantId, siteId);
    const version =
      pkg.make_brand_id !== null && pkg.make_brand_id !== vehicle.make_brand_id
        ? null
        : selectPackageVersion(pkg.versions, businessDay, {
            ...vehicle,
            makeKey: await loadVehicleMakeKey(tx, tenantId),
          });
    if (!version) {
      throw new UnprocessableEntityException({
        code: LABOR_PACKAGE_ERROR_CODES.NO_VALID_VERSION,
        message:
          'No package version is valid for this vehicle today at this site.',
      });
    }

    const groupId = randomUUID();
    const lines = expandPackageItems(version.items, version.fixed_price_net, {
      packageVersionId: version.id,
      packageGroupId: groupId,
      packageName: pkg.name,
    });
    await assertOrderLineSumWithinCapAfterAdd(tx, {
      tenantId,
      siteId,
      orderId,
      added: lines.map(toCapAmounts),
    });
    await assertNewLineNotBilled(tx, tenantId, taskId);
    const created = [];
    // Distinct, increasing timestamps keep the package's item order stable on documents.
    const startedAt = Date.now();
    for (const [index, line] of lines.entries()) {
      const groupPrice = await packagePartPrice(
        tx,
        { tenantId, siteId, orderId, taskId },
        line,
      );
      created.push(
        await tx.workshopTaskLineItem.create({
          data: {
            ...line,
            ...groupPrice,
            tenant_id: tenantId,
            workshop_task_id: taskId,
            createdAt: new Date(startedAt + index),
          },
        }),
      );
    }
    await proposeCoreLines(tx, {
      tenantId,
      lineIds: created
        .filter((line) => line.catalog_item_id)
        .map((line) => line.id),
    });
    await reserveNewPartLines(
      tx,
      this.atp,
      lockReservationRows,
      tenantId,
      siteId,
      created,
    );
    const bumped = await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
    if (bumped.count !== 1) {
      throw new ConflictException('Workshop task changed while adding package');
    }
    return {
      packageVersionId: version.id,
      packageVersion: version.version,
      packageGroupId: groupId,
      lines: created.map((line) => ({
        id: line.id,
        type: line.type,
        itemNo: line.item_no,
        description: line.description,
        qty: Number(line.quantity),
        unitPrice: Number(line.unit_price),
      })),
      lineItemsVersion: task.line_items_version + 1,
    };
  }
}
