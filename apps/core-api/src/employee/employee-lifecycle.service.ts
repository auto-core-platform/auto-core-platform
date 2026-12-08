import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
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

    await this.assertNoWorkshopOrders(
      tenantId,
      id,
      existing.name,
      existing.is_active,
    );

    if (existing.is_active) {
      return this.softDelete(tenantId, id);
    }

    await this.assertNoLinkedRecords(tenantId, id, existing.name);
    return this.hardDelete(tenantId, id, existing.name);
  }

  private async assertNoWorkshopOrders(
    tenantId: string,
    id: string,
    name: string,
    isActive: boolean,
  ): Promise<void> {
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const linkedOrders = await this.prisma.workshopOrder.count({
      where: {
        tenant_id: tenantId,
        mechanic_id: id,
        site_id: { in: sites.map((site) => site.id) },
      },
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
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    await Promise.all([
      this.assertNoWorkRecords(tenantId, id, name),
      this.assertNoHrRecords(tenantId, id, name),
    ]);
  }

  private async assertNoWorkRecords(
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    const [tasks, media, voiceNotes, laborEntries] = await Promise.all([
      this.prisma.workshopTask.count({
        where: { tenant_id: tenantId, mechanic_id: id },
      }),
      this.prisma.workshopMedia.count({
        where: { tenant_id: tenantId, uploaded_by_employee_id: id },
      }),
      this.prisma.workshopVoiceNoteDraft.count({
        where: { tenant_id: tenantId, mechanic_employee_id: id },
      }),
      this.prisma.laborEntry.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
    ]);
    const total = tasks + media + voiceNotes + laborEntries;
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
    tenantId: string,
    id: string,
    name: string,
  ): Promise<void> {
    const [attendance, leave, balances, inspectorEvidence] = await Promise.all([
      this.prisma.attendanceEvent.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
      this.prisma.leaveRequest.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
      this.prisma.employeeLeaveBalance.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
      this.prisma.inspectorEvidenceRevision.count({
        where: { tenant_id: tenantId, employee_id: id },
      }),
    ]);
    const total = attendance + leave + balances + inspectorEvidence;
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
      const deleted = await this.prisma.employee.deleteMany({
        where: { id, tenant_id: tenantId },
      });
      if (deleted.count === 0) {
        throw employeeNotFound(id);
      }
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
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
