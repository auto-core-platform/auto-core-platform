import { Module, Global } from '@nestjs/common';
import { FinanceService } from './finance.service.js';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';
import { FinanceController } from './finance.controller.js';
import { FiscalPeriodUnlockController } from './fiscal-period-unlock.controller.js';
import { FiscalPeriodUnlockService } from './fiscal-period-unlock.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReceivablesController } from './receivables/receivables.controller.js';
import { ReceivablesService } from './receivables/receivables.service.js';
import { DunningEnabledGuard } from './dunning/dunning-enabled.guard.js';
import { DunningSettingsController } from './dunning/dunning-settings.controller.js';
import { DunningSettingsService } from './dunning/dunning-settings.service.js';
import { DunningProposalController } from './dunning/proposal/dunning-proposal.controller.js';
import { DunningProposalService } from './dunning/proposal/dunning-proposal.service.js';
import { AccountingExportModule } from './accounting-export/accounting-export.module.js';

@Global()
@Module({
  imports: [PrismaModule, AccountingExportModule, AuditModule],
  controllers: [
    FinanceController,
    FiscalPeriodUnlockController,
    DunningSettingsController,
    DunningProposalController,
    ReceivablesController,
  ],
  providers: [
    FinanceService,
    FiscalPeriodUnlockService,
    CostBearerPayerService,
    DunningSettingsService,
    DunningProposalService,
    DunningEnabledGuard,
    ReceivablesService,
  ],
  exports: [FinanceService, AccountingExportModule],
})
export class FinanceModule {}
