import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AccountingAllocationBackfillController } from './accounting-allocation-backfill.controller.js';
import { AccountingAllocationBackfillService } from './accounting-allocation-backfill.service.js';
import { AccountingExportController } from './accounting-export.controller.js';
import { AccountingExportReadinessController } from './accounting-export-readiness.controller.js';
import { AccountingExportReadinessService } from './accounting-export-readiness.service.js';
import { AccountingExportNotExportedController } from './not-exported/accounting-export-not-exported.controller.js';
import { AccountingExportNotExportedService } from './not-exported/accounting-export-not-exported.service.js';
import { AccountingExportService } from './accounting-export.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [
    AccountingExportController,
    AccountingExportReadinessController,
    AccountingExportNotExportedController,
    AccountingAllocationBackfillController,
  ],
  providers: [
    AccountingExportService,
    AccountingExportReadinessService,
    AccountingExportNotExportedService,
    AccountingAllocationBackfillService,
  ],
  exports: [AccountingExportService],
})
export class AccountingExportModule {}
