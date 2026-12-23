import { Module, Global } from '@nestjs/common';
import { FinanceService } from './finance.service.js';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';
import { FinanceController } from './finance.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReceivablesController } from './receivables/receivables.controller.js';
import { ReceivablesService } from './receivables/receivables.service.js';
import { DunningEnabledGuard } from './dunning/dunning-enabled.guard.js';
import { DunningSettingsController } from './dunning/dunning-settings.controller.js';
import { DunningSettingsService } from './dunning/dunning-settings.service.js';
import { DunningProposalController } from './dunning/proposal/dunning-proposal.controller.js';
import { DunningProposalService } from './dunning/proposal/dunning-proposal.service.js';
import { PaymentJournalController } from './payment-journal/payment-journal.controller.js';
import { PaymentJournalService } from './payment-journal/payment-journal.service.js';
import { AccountingExportModule } from './accounting-export/accounting-export.module.js';

@Global()
@Module({
  imports: [PrismaModule, AccountingExportModule],
  controllers: [
    FinanceController,
    DunningSettingsController,
    DunningProposalController,
    ReceivablesController,
    PaymentJournalController,
  ],
  providers: [
    FinanceService,
    CostBearerPayerService,
    DunningSettingsService,
    DunningProposalService,
    DunningEnabledGuard,
    ReceivablesService,
    PaymentJournalService,
  ],
  exports: [FinanceService, AccountingExportModule],
})
export class FinanceModule {}
