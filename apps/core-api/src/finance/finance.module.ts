import { Module, Global } from '@nestjs/common';
import { FinanceService } from './finance.service.js';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';
import { FinanceController } from './finance.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DunningEnabledGuard } from './dunning/dunning-enabled.guard.js';
import { DunningSettingsController } from './dunning/dunning-settings.controller.js';
import { DunningSettingsService } from './dunning/dunning-settings.service.js';
import { AccountingExportModule } from './accounting-export/accounting-export.module.js';

@Global()
@Module({
  imports: [PrismaModule, AccountingExportModule],
  controllers: [FinanceController, DunningSettingsController],
  providers: [
    FinanceService,
    CostBearerPayerService,
    DunningSettingsService,
    DunningEnabledGuard,
  ],
  exports: [FinanceService, AccountingExportModule],
})
export class FinanceModule {}
