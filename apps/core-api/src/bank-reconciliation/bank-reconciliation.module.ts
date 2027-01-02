import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { DownPaymentsModule } from '../down-payments/down-payments.module.js';
import { PurchaseModule } from '../purchase/purchase.module.js';
import { BankSupplierBonusService } from './bank-supplier-bonus.service.js';
import { BankDownPaymentService } from './bank-down-payment.service.js';
import { BankIgnoreRulesService } from './bank-ignore-rules.service.js';
import { BankCollectiveService } from './bank-collective.service.js';
import { BankMatchOverviewService } from './bank-match-overview.service.js';
import { BankImportHistoryService } from './bank-import-history.service.js';
import { BankExportService } from './bank-export.service.js';
import { BankFollowUpService } from './bank-follow-up.service.js';
import { BankAllocationService } from './bank-allocation.service.js';
import { BankPayableService } from './bank-payable.service.js';
import { BankSuggestionsService } from './bank-suggestions.service.js';
import { BankReturnSuggestionsService } from './bank-return-suggestions.service.js';
import { BankCandidatesService } from './bank-candidates.service.js';
import { BankReconciliationController } from './bank-reconciliation.controller.js';
import {
  BankReconciliationEnabledGuard,
  BankReconciliationRoleGuard,
} from './bank-reconciliation.guard.js';
import { BankReconciliationService } from './bank-reconciliation.service.js';

@Module({
  imports: [AuditModule, DownPaymentsModule, PurchaseModule],
  controllers: [BankReconciliationController],
  providers: [
    BankAllocationService,
    BankCollectiveService,
    BankExportService,
    BankFollowUpService,
    BankImportHistoryService,
    BankMatchOverviewService,
    BankPayableService,
    BankReconciliationService,
    BankReconciliationEnabledGuard,
    BankReconciliationRoleGuard,
    BankSuggestionsService,
    BankReturnSuggestionsService,
    BankCandidatesService,
    BankDownPaymentService,
    BankIgnoreRulesService,
    BankSupplierBonusService,
  ],
  exports: [BankReconciliationService],
})
export class BankReconciliationModule {}
