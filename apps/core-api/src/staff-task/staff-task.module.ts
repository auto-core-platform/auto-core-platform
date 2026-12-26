import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { StaffTaskController } from './staff-task.controller.js';
import { StaffTaskService } from './staff-task.service.js';

@Module({
  imports: [PrismaModule, AuditModule, CommonModule, SiteModule],
  controllers: [StaffTaskController],
  providers: [StaffTaskService],
})
export class StaffTaskModule {}
