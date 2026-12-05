import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopCheckInStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopCheckInResponseDto } from './dto/workshop-check-in.dto.js';
import { ensureAnnahmeInspectionForOrder } from './workshop-check-in-annahme.helpers.js';
import {
  lockWorkshopCheckInForUpdate,
  lockWorkshopOrderForUpdate,
} from './workshop-check-in-lock.helpers.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';

export function isCheckInUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

export async function ensureInspectionLinked(
  prisma: PrismaService,
  tenantId: string,
  checkInId: string,
) {
  const snapshot = await prisma.workshopCheckIn.findFirst({
    where: { tenant_id: tenantId, id: checkInId },
  });
  if (!snapshot) {
    return null;
  }
  if (
    snapshot.inspection_id ||
    snapshot.status !== WorkshopCheckInStatus.DRAFT
  ) {
    return snapshot;
  }

  return prisma.$transaction(async (tx) => {
    const locked = await lockWorkshopCheckInForUpdate(tx, tenantId, checkInId);
    if (!locked) {
      return null;
    }
    if (locked.inspection_id || locked.status !== WorkshopCheckInStatus.DRAFT) {
      return tx.workshopCheckIn.findFirst({
        where: { tenant_id: tenantId, id: checkInId },
      });
    }

    await lockWorkshopOrderForUpdate(tx, tenantId, locked.workshop_order_id);
    const inspectionId = await ensureAnnahmeInspectionForOrder(
      tx,
      tenantId,
      locked.workshop_order_id,
    );
    if (!inspectionId) {
      return tx.workshopCheckIn.findFirst({
        where: { tenant_id: tenantId, id: checkInId },
      });
    }
    const { count } = await tx.workshopCheckIn.updateMany({
      where: {
        tenant_id: tenantId,
        id: checkInId,
        status: WorkshopCheckInStatus.DRAFT,
        inspection_id: null,
      },
      data: { inspection_id: inspectionId },
    });
    if (count === 0) {
      const current = await tx.workshopCheckIn.findFirst({
        where: { tenant_id: tenantId, id: checkInId },
      });
      if (current?.inspection_id) {
        return current;
      }
      throw new ConflictException({
        code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
        message: 'Check-in changed while linking the reception checklist.',
      });
    }
    return tx.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, id: checkInId },
    });
  });
}

export async function resolveCreateUniqueViolation(
  prisma: PrismaService,
  toResponse: (
    row: NonNullable<Awaited<ReturnType<typeof ensureInspectionLinked>>>,
  ) => Promise<WorkshopCheckInResponseDto>,
  tenantId: string,
  orderId: string,
  requestedId: string,
): Promise<WorkshopCheckInResponseDto> {
  const existingByOrder = await prisma.workshopCheckIn.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
  });
  if (existingByOrder?.id === requestedId) {
    const linked = await ensureInspectionLinked(
      prisma,
      tenantId,
      existingByOrder.id,
    );
    if (!linked) {
      throw new NotFoundException('Workshop check-in not found');
    }
    return toResponse(linked);
  }

  throw new ConflictException({
    code: CHECK_IN_ERROR_CODES.CHECK_IN_EXISTS,
    message: 'This workshop order already has a check-in record.',
    existing_check_in_id: existingByOrder?.id ?? null,
  });
}
