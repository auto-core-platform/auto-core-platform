import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { DunningBlockController } from './dunning-block.controller.js';
import { DunningBlockService } from './dunning-block.service.js';
import { DunningEnabledGuard } from '../finance/dunning/dunning-enabled.guard.js';

@Module({
  imports: [AuditModule],
  controllers: [DunningBlockController],
  providers: [DunningBlockService, DunningEnabledGuard],
})
export class DunningModule {}
