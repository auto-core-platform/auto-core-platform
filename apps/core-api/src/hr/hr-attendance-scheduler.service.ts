import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AttendanceEventSource,
  AttendanceEventType,
  LaborPauseReason,
  Prisma,
} from '@prisma/client';
import { isRetryableTransactionError } from '../common/prisma/is-retryable-transaction-error.js';
import { lockEmployeeAttendance } from './hr-attendance-lock.js';
import { EFFECTIVE_ATTENDANCE_WHERE } from './hr-attendance-sequence.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { openShiftCutoff } from '../scheduler/open-shift-max-age.js';

const MAX_CLOSE_SHIFT_ATTEMPTS = 3;
const INACTIVE_AUTO_CLOSE_NOTE =
  'Auto-Close: Mitarbeiter inaktiv, Ende unbekannt – bitte prüfen';

type ShiftTx = Pick<Prisma.TransactionClient, 'attendanceEvent'>;

/**
 * Start of the open shift: first effective CLOCK_IN after the last CLOCK_OUT.
 * Falls back to the latest event when no CLOCK_IN is found.
 */
async function findOpenShiftStart(
  tx: ShiftTx,
  tenantId: string,
  employeeId: string,
  fallback: Date,
): Promise<Date> {
  const lastOut = await tx.attendanceEvent.findFirst({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      type: AttendanceEventType.CLOCK_OUT,
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
    select: { occurred_at: true },
  });
  const firstIn = await tx.attendanceEvent.findFirst({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      type: AttendanceEventType.CLOCK_IN,
      ...(lastOut ? { occurred_at: { gt: lastOut.occurred_at } } : {}),
      ...EFFECTIVE_ATTENDANCE_WHERE,
    },
    orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
    select: { occurred_at: true },
  });
  return new Date(firstIn?.occurred_at ?? fallback);
}

/**
 * Hourly scheduled job that force-closes open/orphaned attendance shifts.
 *
 * Runs hourly (ADR-0020 §4.2, Feature Spec ruling 13, AUT-3007) and closes only
 * shifts that have been open for more than 14 hours (counted from the shift start), so night shifts across
 * midnight stay open.
 * Sets type = CLOCK_OUT, source = AUTO_SHIFT_CLOSE, occurred_at = now.
 *
 * Uses `SystemPrismaService` (plain PrismaClient without the tenant-isolation
 * extension) because cron jobs run outside request context where
 * `TenantContextStorage` is unset, and this is an intentional cross-tenant
 * maintenance operation.
 */
@Injectable()
export class HrAttendanceSchedulerService {
  private readonly logger = new Logger(HrAttendanceSchedulerService.name);

  constructor(private readonly systemPrisma: SystemPrismaService) {}

  @Cron('0 * * * *', {
    name: 'hr-shift-close',
    timeZone: 'Europe/Vienna',
  })
  async closeOrphanedShifts(): Promise<void> {
    await this.run();
  }

  async run(now: Date = new Date()): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      'hr-shift-close',
      async () => {
        await this.closeOrphanedShiftsWork(now);
      },
      this.logger,
    );
  }

  private async closeOrphanedShiftsWork(now: Date): Promise<void> {
    this.logger.log(
      'HR shift-close job started: querying latest attendance events.',
    );

    const grouped = await this.systemPrisma.attendanceEvent.groupBy({
      by: ['tenant_id', 'employee_id'],
      where: EFFECTIVE_ATTENDANCE_WHERE,
      _max: { occurred_at: true },
    });

    // The 14-hour rule counts from the shift start (first CLOCK_IN after the
    // last CLOCK_OUT), not from the latest event, so it is checked per open
    // shift inside the close transaction.
    const cutoff = openShiftCutoff(now);
    const activePastGroups = grouped.filter(
      (g) => g._max.occurred_at && new Date(g._max.occurred_at) < now,
    );

    if (activePastGroups.length === 0) {
      this.logger.log('HR shift-close job: no orphaned shifts found.');
      return;
    }

    const latestEvents = await this.systemPrisma.attendanceEvent.findMany({
      where: {
        OR: activePastGroups.map((g) => ({
          tenant_id: g.tenant_id,
          employee_id: g.employee_id,
          occurred_at: g._max.occurred_at as Date,
        })),
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        tenant_id: true,
        employee_id: true,
        type: true,
        occurred_at: true,
      },
    });

    const latestPerEmployee = new Map<string, (typeof latestEvents)[0]>();
    for (const event of latestEvents) {
      if (!latestPerEmployee.has(event.employee_id)) {
        latestPerEmployee.set(event.employee_id, event);
      }
    }

    const orphaned = Array.from(latestPerEmployee.values()).filter(
      (event) => event.type !== AttendanceEventType.CLOCK_OUT,
    );

    if (orphaned.length === 0) {
      this.logger.log('HR shift-close job: no orphaned shifts found.');
      return;
    }

    this.logger.log(
      `HR shift-close job: closing ${orphaned.length} orphaned shifts.`,
    );

    await this.closeShiftsInTurn(orphaned, now, cutoff);
  }

  /** One employee after the other; a failure never stops the rest and is reported as an error (AUT-3003). */
  private async closeShiftsInTurn(
    orphaned: { tenant_id: string; employee_id: string }[],
    now: Date,
    cutoff: Date,
  ): Promise<void> {
    let closedCount = 0;
    const failures: { employee: string; error: unknown }[] = [];
    for (const { tenant_id, employee_id } of orphaned) {
      try {
        if (
          await this.closeEmployeeShiftWithRetry(
            tenant_id,
            employee_id,
            now,
            cutoff,
          )
        ) {
          closedCount++;
        }
      } catch (error) {
        failures.push({
          employee: `${employee_id} (tenant ${tenant_id})`,
          error,
        });
      }
    }

    this.logger.log(
      `HR shift-close job completed: closed ${closedCount} shifts.`,
    );
    if (failures.length === 0) {
      return;
    }
    this.logger.error(
      `HR shift-close job: ${failures.length} shift(s) stayed open: ${failures.map((f) => f.employee).join(', ')}.`,
    );
    // Deadlocks and timeouts are picked up by the next run; anything else still fails the job.
    const fatal = failures.find((f) => !isRetryableTransactionError(f.error));
    if (fatal) {
      throw fatal.error;
    }
  }

  private async closeEmployeeShiftWithRetry(
    tenantId: string,
    employeeId: string,
    now: Date,
    cutoff: Date,
  ): Promise<boolean> {
    for (let attempt = 1; attempt <= MAX_CLOSE_SHIFT_ATTEMPTS; attempt++) {
      try {
        return await this.systemPrisma.$transaction(
          async (tx) => {
            await lockEmployeeAttendance(tx, tenantId, employeeId);
            const latest = await tx.attendanceEvent.findFirst({
              where: {
                tenant_id: tenantId,
                employee_id: employeeId,
                ...EFFECTIVE_ATTENDANCE_WHERE,
              },
              orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
              select: {
                type: true,
                occurred_at: true,
                employee: { select: { is_active: true } },
              },
            });

            if (
              !latest ||
              latest.type === AttendanceEventType.CLOCK_OUT ||
              new Date(latest.occurred_at) >= now
            ) {
              return false;
            }

            const shiftStart = await findOpenShiftStart(
              tx,
              tenantId,
              employeeId,
              latest.occurred_at,
            );
            if (shiftStart >= cutoff) {
              return false;
            }

            // AUT-2590: never book hours up to the cut-off for an inactive employee. The
            // shift is closed at its last known event (no booked time) and stays
            // flagged needsReview (AUTO_SHIFT_CLOSE, not yet corrected).
            const inactive = latest.employee?.is_active === false;
            const closedAt = inactive ? latest.occurred_at : now;
            await tx.attendanceEvent.create({
              data: {
                tenant_id: tenantId,
                employee_id: employeeId,
                type: AttendanceEventType.CLOCK_OUT,
                source: AttendanceEventSource.AUTO_SHIFT_CLOSE,
                occurred_at: closedAt,
                ...(inactive ? { note: INACTIVE_AUTO_CLOSE_NOTE } : {}),
              },
            });
            // AUT-3007: order time must end with the attendance (AUT-1478/1492),
            // so the employee's open labor entries close at the same moment.
            // Task and order status stay unchanged (resumable next shift).
            await tx.laborEntry.updateMany({
              where: {
                tenant_id: tenantId,
                employee_id: employeeId,
                ended_at: null,
                started_at: { lte: closedAt },
              },
              data: {
                ended_at: closedAt,
                pause_reason: LaborPauseReason.AUTO_SHIFT_CLOSE,
              },
            });
            return true;
          },
          { isolationLevel: 'ReadCommitted' },
        );
      } catch (error) {
        if (
          !isRetryableTransactionError(error) ||
          attempt === MAX_CLOSE_SHIFT_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
    return false;
  }
}
