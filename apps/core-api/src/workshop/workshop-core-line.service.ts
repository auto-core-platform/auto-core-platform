import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import {
  ALTTEIL_TAX_RATE_DE,
  BATTERY_DEPOSIT_DESCRIPTION,
  BATTERY_DEPOSIT_NET_DE,
  CORE_CHARGE_DESCRIPTION,
  CORE_VALUE_AT_DESCRIPTION,
} from '../invoices/core-lines.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import { assertNewLineNotBilled } from './workshop-billed-lines.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { linkedLineData, type CoreParentLine } from './workshop-core-lines.js';
import type {
  AddWorkshopCoreLineDto,
  SetWorkshopCoreValueDto,
} from './dto/workshop-core-line.dto.js';

type Entity = {
  country_iso: LegalEntityCountry;
  at_core_value_taxation: boolean;
};

type ParentLine = CoreParentLine & {
  line_kind: InvoiceLineKind | null;
  catalog_item: { core_charge_net: Prisma.Decimal | null } | null;
};

type Scope = { tenantId: string; siteId: string; entity: Entity };

function refused(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

/** The line a manual core action creates, with the country and settings rules applied. */
export function manualCoreLine(
  entity: Entity,
  parent: ParentLine,
  dto: AddWorkshopCoreLineDto,
) {
  const isDe = entity.country_iso === LegalEntityCountry.DE;
  const entered =
    dto.amountNet === undefined ? null : new Prisma.Decimal(dto.amountNet);
  const required = (fallback: Prisma.Decimal | null | undefined) => {
    const amount = entered ?? fallback;
    if (!amount) {
      throw refused('CORE_AMOUNT_REQUIRED', 'Enter a net amount for the line.');
    }
    return amount;
  };
  if (dto.kind === 'CORE_VALUE_AT') {
    if (isDe || !entity.at_core_value_taxation) {
      throw refused(
        'CORE_VALUE_AT_NOT_ENABLED',
        'The core value line is not enabled for this legal entity.',
      );
    }
    return {
      kind: InvoiceLineKind.CORE_VALUE_AT,
      description: CORE_VALUE_AT_DESCRIPTION,
      quantity: new Prisma.Decimal(1),
      unitPrice: required(null),
    };
  }
  if (dto.kind === 'BATTERY_DEPOSIT') {
    return {
      kind: InvoiceLineKind.BATTERY_DEPOSIT,
      description: BATTERY_DEPOSIT_DESCRIPTION,
      quantity: parent.quantity,
      unitPrice: required(isDe ? BATTERY_DEPOSIT_NET_DE : null),
      ...(isDe ? { taxRate: ALTTEIL_TAX_RATE_DE } : {}),
    };
  }
  return {
    kind: InvoiceLineKind.CORE_CHARGE,
    description: CORE_CHARGE_DESCRIPTION[entity.country_iso],
    quantity: parent.quantity,
    unitPrice: required(parent.catalog_item?.core_charge_net),
  };
}

@Injectable()
export class WorkshopCoreLineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  addCoreLine(
    orderId: string,
    taskId: string,
    lineId: string,
    dto: AddWorkshopCoreLineDto,
  ) {
    return this.write(orderId, taskId, async (tx, scope) => {
      const parent = await this.findPartLine(tx, scope, taskId, lineId);
      const proposal = manualCoreLine(scope.entity, parent, dto);
      const existing = await tx.workshopTaskLineItem.findFirst({
        where: {
          tenant_id: scope.tenantId,
          linked_line_id: lineId,
          line_kind: proposal.kind,
        },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          code: 'CORE_LINE_EXISTS',
          message: 'This part already has such a line.',
        });
      }
      await assertNewLineNotBilled(tx, scope.tenantId, taskId);
      if (proposal.kind === InvoiceLineKind.CORE_CHARGE) {
        await tx.workshopTaskLineItem.updateMany({
          where: { id: lineId, tenant_id: scope.tenantId },
          data: { line_kind: InvoiceLineKind.PART_EXCHANGE },
        });
      }
      const created = await tx.workshopTaskLineItem.create({
        data: linkedLineData(scope.tenantId, parent, proposal),
      });
      return { id: created.id };
    });
  }

  /** The old part was handed over at once: the deposit line goes. */
  removeCoreLine(
    orderId: string,
    taskId: string,
    lineId: string,
    coreLineId: string,
  ) {
    return this.write(orderId, taskId, async (tx, scope) => {
      await assertLinesNotBilled(tx, scope.tenantId, [coreLineId]);
      const removed = await tx.workshopTaskLineItem.deleteMany({
        where: {
          id: coreLineId,
          tenant_id: scope.tenantId,
          workshop_task_id: taskId,
          linked_line_id: lineId,
        },
      });
      if (removed.count !== 1) {
        throw new NotFoundException('Core line not found');
      }
      return { id: coreLineId };
    });
  }

  setCoreValue(
    orderId: string,
    taskId: string,
    lineId: string,
    dto: SetWorkshopCoreValueDto,
  ) {
    return this.write(orderId, taskId, async (tx, scope) => {
      if (scope.entity.country_iso !== LegalEntityCountry.DE) {
        throw refused(
          'ALTTEIL_VAT_NOT_APPLICABLE',
          'VAT on the old part applies to German legal entities only.',
        );
      }
      const parent = await this.findPartLine(tx, scope, taskId, lineId);
      if (parent.line_kind !== InvoiceLineKind.PART_EXCHANGE) {
        throw refused(
          'CORE_LINE_NOT_EXCHANGE_PART',
          'The line is not an exchange part.',
        );
      }
      await assertLinesNotBilled(tx, scope.tenantId, [lineId]);
      await tx.workshopTaskLineItem.updateMany({
        where: { id: lineId, tenant_id: scope.tenantId },
        data: {
          core_value_net:
            dto.coreValueNet === null
              ? null
              : new Prisma.Decimal(dto.coreValueNet),
        },
      });
      return { id: lineId };
    });
  }

  private async findPartLine(
    tx: Prisma.TransactionClient,
    scope: Scope,
    taskId: string,
    lineId: string,
  ): Promise<ParentLine> {
    const line = await tx.workshopTaskLineItem.findFirst({
      where: {
        id: lineId,
        tenant_id: scope.tenantId,
        workshop_task_id: taskId,
        type: WorkshopLineItemType.PART,
        NOT: {
          part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      },
      include: { catalog_item: { select: { core_charge_net: true } } },
    });
    if (!line) throw new NotFoundException('Part line not found');
    return line;
  }

  /** Role, scope, editable order, task lock, line version and estimate overrun, as for other line edits. */
  private async write<T>(
    orderId: string,
    taskId: string,
    change: (tx: Prisma.TransactionClient, scope: Scope) => Promise<T>,
  ): Promise<T> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Editing core lines');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const result = await this.prisma.$transaction(async (tx) => {
      const task = await tx.workshopTask.findFirst({
        where: {
          id: taskId,
          tenant_id: tenantId,
          workshop_order_id: orderId,
          workshop_order: { site_id: siteId },
        },
        select: { workshop_order: { select: { status: true } } },
      });
      if (!task) throw new NotFoundException('Workshop task not found');
      const { status } = task.workshop_order;
      if (
        status === WorkshopOrderStatus.INVOICED ||
        status === WorkshopOrderStatus.CANCELLED
      ) {
        throw new ConflictException('Workshop order cannot be edited');
      }
      await lockWorkshopRows({
        tx,
        tableName: 'workshop_tasks',
        tenantId,
        ids: [taskId],
        siteId,
      });
      const site = await tx.site.findFirst({
        where: { id: siteId, tenant_id: tenantId },
        select: {
          legal_entity: {
            select: { country_iso: true, at_core_value_taxation: true },
          },
        },
      });
      if (!site) throw new NotFoundException('Site not found');
      const value = await change(tx, {
        tenantId,
        siteId,
        entity: site.legal_entity,
      });
      await tx.workshopTask.updateMany({
        where: { id: taskId, tenant_id: tenantId },
        data: { line_items_version: { increment: 1 } },
      });
      return value;
    });
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      tenantId,
      orderId,
    );
    return result;
  }
}
