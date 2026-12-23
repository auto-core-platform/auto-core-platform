import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  EmployeeProductivityResponseDto,
  SetEmployeeProductivityDto,
} from './dto/employee-productivity.dto.js';
import { EmployeeLeaveService } from './employee-leave.service.js';
import {
  findProductivityRecords,
  PRODUCTIVITY_BASELINE_DATE,
  productivityOn,
  setProductivity,
} from './employee-productivity.js';

@Injectable()
export class EmployeeProductivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly leaveService: EmployeeLeaveService,
  ) {}

  async get(id: string): Promise<EmployeeProductivityResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { role } = await this.findEmployee(tenantId, id);
    const records = await findProductivityRecords(this.prisma, tenantId, id);
    const today = await this.leaveService.getCurrentLocalDate(tenantId);
    return {
      currentPercent: productivityOn(
        records,
        role,
        today.toISOString().slice(0, 10),
      ).productive_percent,
      entries: records.map((record) => ({
        effectiveFrom:
          record.effective_from.getTime() ===
          PRODUCTIVITY_BASELINE_DATE.getTime()
            ? null
            : record.effective_from.toISOString().slice(0, 10),
        productivePercent: record.productive_percent,
        role: record.role,
      })),
    };
  }

  async set(
    id: string,
    dto: SetEmployeeProductivityDto,
  ): Promise<EmployeeProductivityResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { role } = await this.findEmployee(tenantId, id);
    await this.prisma.$transaction((tx) =>
      setProductivity(
        tx,
        { tenantId, employeeId: id },
        role,
        new Date(`${dto.effectiveFrom}T00:00:00.000Z`),
        dto.productivePercent,
      ),
    );
    return this.get(id);
  }

  private async findEmployee(tenantId: string, id: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id, tenant_id: tenantId },
      select: { role: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee with ID ${id} not found`);
    }
    return employee;
  }
}
