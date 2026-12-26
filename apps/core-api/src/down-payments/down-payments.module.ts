import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DownPaymentsController } from './down-payments.controller.js';
import { DownPaymentsService } from './down-payments.service.js';

@Module({
  imports: [PrismaModule, CommonModule, AuditModule, InvoicesModule],
  controllers: [DownPaymentsController],
  providers: [DownPaymentsService],
  exports: [DownPaymentsService],
})
export class DownPaymentsModule {}
