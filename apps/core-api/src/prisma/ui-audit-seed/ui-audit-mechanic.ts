import { EmployeeRole } from '@prisma/client';
import { MechanicExecutionService } from '../../mechanic/mechanic-execution.service.js';
import { SystemPrismaService } from '../system-prisma.service.js';
import {
  loadActor,
  service,
  UI_AUDIT_MECHANIC_EMAIL,
  type UiAuditSeedContext,
} from './ui-audit-context.js';

/**
 * AUT-1271: the TECH test user `tablet-mechanic@auto.core.at` needs an active MECHANIC employee.
 * `/mechanic/queue` and the clock (`/hr/me/clock`) resolve the signed-in user through
 * `Employee.user_id` with `is_active` (and role MECHANIC for the queue). The default demo fixtures
 * leave this user unlinked on purpose (the E2E baseline uses them), so only this seed links it.
 * An existing link that was deactivated or given another role is repaired.
 */
export async function ensureUiAuditMechanicEmployee(
  ctx: UiAuditSeedContext,
): Promise<string> {
  const mechanic = await loadActor(
    service(ctx, SystemPrismaService),
    ctx.tenantId,
    UI_AUDIT_MECHANIC_EMAIL,
  );
  const existing = await ctx.prisma.employee.findFirst({
    where: { tenant_id: ctx.tenantId, user_id: mechanic.userId },
    select: { id: true, role: true, is_active: true },
  });
  if (existing) {
    if (existing.role !== EmployeeRole.MECHANIC || !existing.is_active) {
      await ctx.prisma.employee.updateMany({
        where: { id: existing.id, tenant_id: ctx.tenantId },
        data: { role: EmployeeRole.MECHANIC, is_active: true },
      });
      ctx.log('mechanic: linked employee reactivated as MECHANIC');
    }
    return existing.id;
  }
  const employee = await ctx.prisma.employee.create({
    data: {
      tenant_id: ctx.tenantId,
      user_id: mechanic.userId,
      name: 'Lukas Hofer',
      role: EmployeeRole.MECHANIC,
      is_active: true,
      hired_on: new Date('2019-03-01T00:00:00.000Z'),
      annual_leave_minutes: 25 * 8 * 60,
    },
    select: { id: true },
  });
  return employee.id;
}

/**
 * Reads the queue the way `GET /api/mechanic/queue` does and logs its size. The workshop step
 * assigns orders to this mechanic; testers can finish those tasks, so an empty queue is a
 * warning, not a failure (the seed never recreates orders that already exist).
 */
export async function checkUiAuditMechanicQueue(
  ctx: UiAuditSeedContext,
  mechanicEmployeeId: string,
): Promise<number> {
  const queue = await service(ctx, MechanicExecutionService).getMechanicQueue(
    mechanicEmployeeId,
  );
  if (queue.length === 0) {
    ctx.log(
      `mechanic: WARNING: queue of ${UI_AUDIT_MECHANIC_EMAIL} is empty; /mechanic/queue will show no tasks. Assigned UIA- orders may have been finished; reset the database to restore them.`,
    );
  } else {
    ctx.log(
      `mechanic: queue of ${UI_AUDIT_MECHANIC_EMAIL} has ${queue.length} tasks`,
    );
  }
  return queue.length;
}
