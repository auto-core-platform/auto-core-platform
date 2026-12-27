import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { SafetyDefectAnswerDto } from './dto/safety-defect.dto.js';

/** Open until the office records that the customer was informed; a "no" keeps it open. */
export const OPEN_SAFETY_DEFECT_FILTER = {
  OR: [{ customer_informed: null }, { customer_informed: false }],
} satisfies Prisma.WorkshopSafetyDefectWhereInput;

export const OPEN_SAFETY_DEFECTS_INCLUDE = {
  where: OPEN_SAFETY_DEFECT_FILTER,
  orderBy: { createdAt: 'asc' },
  select: {
    id: true,
    workshop_task_id: true,
    finding_text: true,
    customer_informed: true,
    createdAt: true,
  },
} satisfies Prisma.WorkshopOrder$safety_defectsArgs;

export type OpenSafetyDefectRow = Prisma.WorkshopSafetyDefectGetPayload<{
  select: typeof OPEN_SAFETY_DEFECTS_INCLUDE.select;
}>;

export function toOpenSafetyDefects(rows: OpenSafetyDefectRow[]) {
  return rows.map((row) => ({
    id: row.id,
    workshop_task_id: row.workshop_task_id,
    finding_text: row.finding_text,
    customer_informed: row.customer_informed,
    created_at: row.createdAt.toISOString(),
  }));
}

function answerRequired() {
  return new ConflictException({
    code: 'WORKSHOP_SAFETY_DEFECT_ANSWER_REQUIRED',
    message: 'Answer whether the customer was informed of the safety defect.',
  });
}

function informedName(answer: SafetyDefectAnswerDto): string | null {
  if (!answer.customerInformed) return null;
  const name = answer.informedName?.trim();
  if (!name) {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_SAFETY_DEFECT_NAME_REQUIRED',
      message: 'Enter the name of the person you informed.',
    });
  }
  return name;
}

/**
 * AUT-3197: an order with open safety defects is only completed or handed over with an answer to "Kunde
 * informiert?". The answer is stored on every open defect with the user and the time.
 */
export async function requireSafetyDefectAnswer(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    answer: SafetyDefectAnswerDto | undefined;
    actorUserId: () => Promise<string | null>;
  },
): Promise<void> {
  const { tenantId, orderId, answer } = params;
  const open = await tx.workshopSafetyDefect.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      ...OPEN_SAFETY_DEFECT_FILTER,
    },
    select: { id: true },
  });
  if (open.length === 0) return;
  if (!answer) throw answerRequired();

  await tx.workshopSafetyDefect.updateMany({
    where: { tenant_id: tenantId, id: { in: open.map((row) => row.id) } },
    data: {
      customer_informed: answer.customerInformed,
      informed_name: informedName(answer),
      answered_at: new Date(),
      answered_by_user_id: await params.actorUserId(),
    },
  });
}
