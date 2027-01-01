import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCanDeactivate } from './employee-deactivation.guard.js';
import { EmployeeDeleteResponseDto } from './dto/employee.dto.js';

export const EMPLOYEE_NOT_FOUND_CODE = 'EMPLOYEE_NOT_FOUND';
export const EMPLOYEE_HAS_WORKSHOP_ORDERS_CODE = 'EMPLOYEE_HAS_WORKSHOP_ORDERS';
export const EMPLOYEE_HAS_WORK_RECORDS_CODE = 'EMPLOYEE_HAS_WORK_RECORDS';
export const EMPLOYEE_HAS_HR_RECORDS_CODE = 'EMPLOYEE_HAS_HR_RECORDS';
export const EMPLOYEE_HAS_LINKED_RECORDS_CODE = 'EMPLOYEE_HAS_LINKED_RECORDS';

function employeeNotFound(id: string): NotFoundException {
  return new NotFoundException({
    code: EMPLOYEE_NOT_FOUND_CODE,
    message: `Employee with ID ${id} not found`,
  });
}

/** AUT-1399: every delete conflict has its own code plus name and count for the UI text. */
function deleteConflict(
  code: string,
  message: string,
  employeeName: string,
  count?: number,
  isActive?: boolean,
): ConflictException {
  return new ConflictException({
    code,
    message,
    employeeName,
    ...(count === undefined ? {} : { count: String(count) }),
    ...(isActive === undefined ? {} : { isActive: String(isActive) }),
  });
}

type LifecycleDb = Prisma.TransactionClient | PrismaService;

@Injectable()
export class EmployeeLifecycleService {
  constructor(private readonly prisma: PrismaService) {}

  async remove(
    tenantId: string,
    id: string,
  ): Promise<EmployeeDeleteResponseDto> {
    const existing = await this.prisma.employee.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw employeeNotFound(id);
    }

    if (existing.is_active) {
      await this.assertNoWorkshopOrders(
        this.prisma,
        tenantId,
        id,
        existing.name,
        true,
      );
      await assertCanDeactivate(this.prisma, tenantId, existing);
      return this.softDelete(tenantId, id);
    }

    return this.hardDelete(tenantId, id, existing.name);
  }

  private async assertNoWorkshopOrders(
    db: LifecycleDb,
    tenantId: string,
    id: string,
    name: string,
    isActive: boolean,
  ): Promise<void> {
    // site-scope-exempt: orders without a site must count too (AUT-2219)
    const linkedOrders = await db.workshopOrder.count({
      where: { tenant_id: tenantId, mechanic_id: id },
    });
    if (linkedOrders > 0) {
      throw deleteConflict(
        EMPLOYEE_HAS_WORKSHOP_ORDERS_CODE,
        `Cannot delete employee with ${linkedOrders} linked workshop orders`,
        name,
        linkedOrders,
        isActive,
      );
    }
  }

  private async assertNoLinkedRecords(
    db: LifecycleDb,
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    await Promise.all([
      this.assertNoWorkRecords(db, tenantId, id, name),
      this.assertNoHrRecords(db, tenantId, id, name),
    ]);
  }

  private async assertNoWorkRecords(
    db: LifecycleDb,
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    const [
      tasks,
      media,
      voiceNotes,
      acceptedVoiceNotes,
      laborEntries,
      licenceChecks,
      tyreEvents,
      advisedOrders,
    ] = await Promise.all([
      db.workshopTask.count({
        where: { tenant_id: tenantId, mechanic_id: id },
      }),
      db.workshopMedia.count({
        where: { tenant_id: tenantId, uploaded_by_employee_id: id },
      }),
      db.workshopVoiceNoteDraft.count({
        where: { tenant_id: tenantId, mechanic_employee_id: id },
      }),
      db.workshopVoiceNoteDraft.count({
        where: { tenant_id: tenantId, accepted_by_employee_id: id },
      }),
      db.laborEntry.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
      db.loanerBooking.count({
        where: { tenant_id: tenantId, licence_checked_by_id: id },
      }),
      db.tyreSetEvent.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
      // site-scope-exempt: orders of every site keep their service adviser (AUT-4906)
      db.workshopOrder.count({
        where: { tenant_id: tenantId, service_advisor_id: id },
      }),
    ]);
    const total =
      tasks +
      media +
      voiceNotes +
      acceptedVoiceNotes +
      laborEntries +
      licenceChecks +
      tyreEvents +
      advisedOrders;
    if (total > 0) {
      throw deleteConflict(
        EMPLOYEE_HAS_WORK_RECORDS_CODE,
        'Cannot delete employee with linked work records',
        name,
        total,
      );
    }
  }

  private async assertNoHrRecords(
    db: LifecycleDb,
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    const [attendance, requests, leave, balances, inspectorEvidence] =
      await Promise.all([
        db.attendanceEvent.count({
          where: { tenant_id: tenantId, employee_id: id },
        }),
        db.attendanceCorrectionRequest.count({
          where: { tenant_id: tenantId, employee_id: id },
        }),
        db.leaveRequest.count({
          where: { tenant_id: tenantId, employee_id: id },
        }),
        db.employeeLeaveBalance.count({
          where: { tenant_id: tenantId, employee_id: id },
        }),
        db.inspectorEvidenceRevision.count({
          where: { tenant_id: tenantId, employee_id: id },
        }),
      ]);
    const total = attendance + requests + leave + balances + inspectorEvidence;
    if (total > 0) {
      throw deleteConflict(
        EMPLOYEE_HAS_HR_RECORDS_CODE,
        'Cannot delete employee with attendance, leave, balance, or inspector evidence records',
        name,
        total,
      );
    }
  }

  private async softDelete(
    tenantId: string,
    id: string,
  ): Promise<EmployeeDeleteResponseDto> {
    const updated = await this.prisma.employee.updateMany({
      where: { id, tenant_id: tenantId },
      data: { is_active: false },
    });
    if (updated.count === 0) {
      throw employeeNotFound(id);
    }
    return { id, isActive: false };
  }

  private async hardDelete(
    tenantId: string,
    id: string,
    name: string,
  ): Promise<EmployeeDeleteResponseDto> {
    try {
      // Serializable: a link created concurrently to the counted rows makes
      // one side fail with P2034 instead of SetNull silently clearing it.
      await this.prisma.$transaction(
        async (tx) => {
          await this.assertNoWorkshopOrders(tx, tenantId, id, name, false);
          await this.assertNoLinkedRecords(tx, tenantId, id, name);
          const deleted = await tx.employee.deleteMany({
            where: { id, tenant_id: tenantId },
          });
          if (deleted.count === 0) {
            throw employeeNotFound(id);
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2003' || error.code === 'P2034')
      ) {
        throw deleteConflict(
          EMPLOYEE_HAS_LINKED_RECORDS_CODE,
          'Cannot delete employee because linked records were created concurrently',
          name,
        );
      }
      throw error;
    }
    return { id, deleted: true };
  }
}
