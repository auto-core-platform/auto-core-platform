import { Module, Global } from '@nestjs/common';
import { FinanceService } from './finance.service.js';
import { RevenueStatementService } from './revenue-statement.service.js';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';
import { FinanceController } from './finance.controller.js';
import { BookingLockController } from './booking-lock.controller.js';
import { BookingLockService } from './booking-lock.service.js';
import { FiscalClosingController } from './fiscal-closing.controller.js';
import { FiscalClosingService } from './fiscal-closing.service.js';
import { FiscalPeriodUnlockController } from './fiscal-period-unlock.controller.js';
import { FiscalPeriodUnlockService } from './fiscal-period-unlock.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReceivablesController } from './receivables/receivables.controller.js';
import { ReceivablesService } from './receivables/receivables.service.js';
import { ReceivableFlagController } from './receivables/receivable-flag.controller.js';
import { ReceivableFlagService } from './receivables/receivable-flag.service.js';
import { ReceivableContactService } from './receivables/receivable-contact.service.js';
import { CustomerStatementController } from './receivables/statement/customer-statement.controller.js';
import { CustomerStatementService } from './receivables/statement/customer-statement.service.js';
import { VehicleDepositsService } from './receivables/vehicle-deposits.service.js';
import { CustomerAdvancesService } from './receivables/customer-advances.service.js';
import { DunningEnabledGuard } from './dunning/dunning-enabled.guard.js';
import { DunningSettingsController } from './dunning/dunning-settings.controller.js';
import { DunningSettingsService } from './dunning/dunning-settings.service.js';
import { DunningProposalController } from './dunning/proposal/dunning-proposal.controller.js';
import { DunningProposalService } from './dunning/proposal/dunning-proposal.service.js';
import { DunningApprovalController } from './dunning/notice/dunning-approval.controller.js';
import { DunningApprovalService } from './dunning/notice/dunning-approval.service.js';
import { DunningNoticeStatusController } from './dunning/notice/dunning-notice-status.controller.js';
import { DunningNoticeStatusService } from './dunning/notice/dunning-notice-status.service.js';
import { PaymentJournalController } from './payment-journal/payment-journal.controller.js';
import { PaymentJournalService } from './payment-journal/payment-journal.service.js';
import { RecapitulativeStatementController } from './recapitulative-statement/recapitulative-statement.controller.js';
import { RecapitulativeStatementService } from './recapitulative-statement/recapitulative-statement.service.js';
import { DunningNoticePdfController } from './dunning/notice/pdf/dunning-notice-pdf.controller.js';
import { DunningNoticePdfRenderer } from './dunning/notice/pdf/dunning-notice-pdf.renderer.js';
import { DunningNoticePdfService } from './dunning/notice/pdf/dunning-notice-pdf.service.js';
import { CommonModule } from '../common/common.module.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { AccountingExportModule } from './accounting-export/accounting-export.module.js';
import { DashboardRevenueController } from './dashboard-revenue/dashboard-revenue.controller.js';
import { DashboardRevenueService } from './dashboard-revenue/dashboard-revenue.service.js';

@Global()
@Module({
  imports: [
    PrismaModule,
    AccountingExportModule,
    AuditModule,
    CommonModule,
    DocumentBrandingModule,
  ],
  controllers: [
    FinanceController,
    BookingLockController,
    FiscalClosingController,
    FiscalPeriodUnlockController,
    DunningSettingsController,
    DunningProposalController,
    DunningApprovalController,
    DunningNoticeStatusController,
    DunningNoticePdfController,
    ReceivablesController,
    ReceivableFlagController,
    CustomerStatementController,
    DashboardRevenueController,
    PaymentJournalController,
    RecapitulativeStatementController,
  ],
  providers: [
    FinanceService,
    BookingLockService,
    FiscalClosingService,
    FiscalPeriodUnlockService,
    RevenueStatementService,
    CostBearerPayerService,
    DunningSettingsService,
    DunningProposalService,
    DunningApprovalService,
    DunningNoticeStatusService,
    DunningNoticePdfRenderer,
    DunningNoticePdfService,
    DunningEnabledGuard,
    ReceivablesService,
    ReceivableFlagService,
    ReceivableContactService,
    CustomerStatementService,
    VehicleDepositsService,
    CustomerAdvancesService,
    DashboardRevenueService,
    PaymentJournalService,
    RecapitulativeStatementService,
  ],
  exports: [FinanceService, AccountingExportModule],
})
export class FinanceModule {}
