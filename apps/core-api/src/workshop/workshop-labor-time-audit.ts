import { BadRequestException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  LaborStandardTimeSource,
  type Prisma,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { ReplaceWorkshopTaskLineItemsDto } from './dto/replace-workshop-task-line-items.dto.js';

type NewItem = ReplaceWorkshopTaskLineItemsDto['items'][number];

/**
 * The time of the chosen fitment in AW, null for the general time. A chosen time
 * needs the line's operation, and a chosen fitment must be one of its own.
 */
async function chosenFitmentAw(
  tx: Prisma.TransactionClient,
  tenantId: string,
  item: NewItem,
): Promise<string | null> {
  if (!item.laborOperationId) {
    throw new BadRequestException('A chosen time needs a laborOperationId');
  }
  if (!item.standardTimeFitmentId) return null;
  const fitment = await tx.laborFitment.findFirst({
    where: {
      id: item.standardTimeFitmentId,
      tenant_id: tenantId,
      labor_operation_id: item.laborOperationId,
    },
    select: { standard_aw: true },
  });
  if (!fitment) {
    throw new BadRequestException(
      'standardTimeFitmentId does not belong to the labor operation of the line',
    );
  }
  return fitment.standard_aw?.toFixed(2) ?? null;
}

/**
 * Audit row for every new line whose time the user chose between several,
 * written inside the transaction that creates the lines.
 */
export async function auditChosenLaborTimes(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: NewItem[],
  records: Prisma.WorkshopTaskLineItemCreateManyInput[],
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  for (const [index, item] of items.entries()) {
    const record = records[index];
    if (record.standard_time_source !== LaborStandardTimeSource.CHOSEN) {
      continue;
    }
    const fitmentAw = await chosenFitmentAw(tx, tenantId, item);
    await tx.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'WorkshopTaskLineItem',
        entity_id: record.id as string,
        entity_label: item.itemNo,
        action: AuditLogAction.CREATE,
        actor_user_id: user?.userId ?? null,
        actor_role: user?.role ?? null,
        actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
        request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
        source: 'workshop.labor-time.chosen',
        after: {
          standard_aw: item.standardAw ?? null,
          standard_time_source: LaborStandardTimeSource.CHOSEN,
          standard_time_fitment_id: item.standardTimeFitmentId ?? null,
          fitment_standard_aw: fitmentAw,
        },
      },
    });
  }
}
