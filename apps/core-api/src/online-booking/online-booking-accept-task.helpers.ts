import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createPickerlTaskAndInspection } from '../workshop/workshop-pickerl.helpers.js';
import type { APPOINTMENT_TYPE_SEEDS } from './online-booking.constants.js';

const INSPECTION_57A_KEY =
  'inspection_57a' satisfies (typeof APPOINTMENT_TYPE_SEEDS)[number]['key'];

/**
 * AUT-1884: an accepted request keeps its appointment type. A §57a type creates the same task and checklist as
 * the §57a order from "Pickerl fällig"; every other type becomes a task named after the type. The type's
 * duration goes into the task's mechanic notes. Without the tenant's §57a checklist the order still gets the
 * plain task, so accepting never fails on a missing template.
 */
export async function createAppointmentTypeTask(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  appointmentTypeId: string,
): Promise<void> {
  const type = await tx.workshopAppointmentType.findFirstOrThrow({
    where: { id: appointmentTypeId, tenant_id: tenantId },
    select: { name: true, seed_key: true, default_duration_minutes: true },
  });
  const duration = `${type.default_duration_minutes} min`;
  if (type.seed_key === INSPECTION_57A_KEY) {
    try {
      await createPickerlTaskAndInspection(tx, tenantId, orderId, duration);
      return;
    } catch (error) {
      if (!(error instanceof NotFoundException)) {
        throw error;
      }
    }
  }
  await tx.workshopTask.create({
    data: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      title: type.name,
      mechanic_notes: duration,
      // Without a template the flag stays, so the checklist can be added later (AUT-3204).
      ...(type.seed_key === INSPECTION_57A_KEY && { is_pickerl: true }),
    },
  });
}
