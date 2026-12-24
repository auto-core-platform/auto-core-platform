import { Module } from '@nestjs/common';
import { HrModule } from '../hr/hr.module.js';
import { InspectorEvidenceModule } from '../inspector-evidence/inspection-evidence.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TenantMemberModule } from '../tenant-member/tenant-member.module.js';
import { EmployeeProductivityController } from './employee-productivity.controller.js';
import { EmployeeProductivityService } from './employee-productivity.service.js';
import { EmployeeController } from './employee.controller.js';
import { EmployeeLeaveService } from './employee-leave.service.js';
import { EmployeeLifecycleService } from './employee-lifecycle.service.js';
import { EmployeeService } from './employee.service.js';

@Module({
  imports: [
    PrismaModule,
    HrModule,
    InspectorEvidenceModule,
    TenantMemberModule,
  ],
  controllers: [EmployeeController, EmployeeProductivityController],
  providers: [
    EmployeeService,
    EmployeeLifecycleService,
    EmployeeLeaveService,
    EmployeeProductivityService,
  ],
  exports: [EmployeeService],
})
export class EmployeeModule {}
