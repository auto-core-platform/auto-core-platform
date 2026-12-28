import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AtSigningService } from './austria/at-signing.service.js';
import { RegisterOutageService } from './austria/register-outage.service.js';
import { AustrianRegisterService } from './austria/austrian-register.service.js';
import { AUSTRIAN_SETUP_PROVIDER } from './austria/austrian-setup.types.js';
import { FiscalProviderAccountService } from './austria/fiscal-provider-account.service.js';
import { FiskalyAtSetupAdapter } from './austria/fiskaly-at-setup.adapter.js';
import { RegisterDutiesService } from './austria/register-duties.service.js';
import { RegisterExportService } from './austria/register-export.service.js';
import { CashActorService } from './cash-actor.service.js';
import { CashAuthorizationService } from './cash-authorization.service.js';
import { CashRegisterAccessController } from './cash-register-access.controller.js';
import { CashRegisterActionsController } from './cash-register-actions.controller.js';
import { CashRegisterSettingsService } from './cash-register-settings.service.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
import { CashRegisterController } from './cash-register.controller.js';
import { CashRegisterService } from './cash-register.service.js';
import { CashClosingController } from './closing/cash-closing.controller.js';
import { CashClosingService } from './closing/cash-closing.service.js';
import { PaymentMethodCorrectionService } from './closing/payment-method-correction.service.js';
import { ClosingTransferService } from './germany/export/closing-transfer.service.js';
import { GERMAN_DSFINVK_PROVIDER } from './germany/export/dsfinvk.types.js';
import { FiskalyDsfinvkAdapter } from './germany/export/fiskaly-dsfinvk.adapter.js';
import { GermanArchiveService } from './germany/export/german-archive.service.js';
import { GermanExportController } from './germany/export/german-export.controller.js';
import { GermanExportJob } from './germany/export/german-export.job.js';
import { GermanExportService } from './germany/export/german-export.service.js';
import { GermanRegisterService } from './germany/german-register.service.js';
import { GermanTaxReportService } from './germany/german-tax-report.service.js';
import { GermanTseUnitService } from './germany/german-tse-unit.service.js';
import { FiskalySignDeAdapter } from './germany/fiskaly-sign-de.adapter.js';
import { GERMAN_TSE_PROVIDER } from './germany/german-tse.types.js';
import { CashBookService } from './movements/cash-book.service.js';
import { CashMovementController } from './movements/cash-movement.controller.js';
import { CashMovementService } from './movements/cash-movement.service.js';
import { OldDocumentService } from './movements/old-document.service.js';
import { RegisterBookingService } from './movements/register-booking.service.js';
import { RegisterPayoutService } from './movements/register-payout.service.js';
import { RegisterContextService } from './payment/register-context.service.js';
import { RegisterPaymentOptionsService } from './payment/register-payment-options.service.js';
import { RegisterPaymentController } from './payment/register-payment.controller.js';
import { RegisterPaymentService } from './payment/register-payment.service.js';
import { RegisterReceiptService } from './payment/register-receipt.service.js';
import { RegisterRecoveryService } from './payment/register-recovery.service.js';
import { RegisterSigningService } from './payment/register-signing.service.js';

@Module({
  imports: [PrismaModule, CommonModule, NotificationSenderModule],
  controllers: [
    CashRegisterController,
    CashRegisterAccessController,
    CashRegisterActionsController,
    RegisterPaymentController,
    CashMovementController,
    CashClosingController,
    GermanExportController,
  ],
  providers: [
    CashRegisterService,
    CashRegisterSiteService,
    CashRegisterSettingsService,
    CashActorService,
    CashAuthorizationService,
    AustrianRegisterService,
    AtSigningService,
    RegisterOutageService,
    FiscalProviderAccountService,
    GermanRegisterService,
    GermanTaxReportService,
    GermanTseUnitService,
    ClosingTransferService,
    GermanArchiveService,
    GermanExportService,
    GermanExportJob,
    RegisterContextService,
    RegisterPaymentOptionsService,
    RegisterPaymentService,
    RegisterReceiptService,
    RegisterRecoveryService,
    RegisterSigningService,
    RegisterExportService,
    RegisterDutiesService,
    CashBookService,
    CashMovementService,
    OldDocumentService,
    RegisterBookingService,
    RegisterPayoutService,
    CashClosingService,
    PaymentMethodCorrectionService,
    {
      provide: AUSTRIAN_SETUP_PROVIDER,
      useFactory: () => new FiskalyAtSetupAdapter(),
    },
    {
      provide: GERMAN_TSE_PROVIDER,
      useFactory: () => new FiskalySignDeAdapter(),
    },
    {
      provide: GERMAN_DSFINVK_PROVIDER,
      useFactory: () => new FiskalyDsfinvkAdapter(),
    },
  ],
  exports: [
    RegisterRecoveryService,
    RegisterPayoutService,
    RegisterPaymentOptionsService,
  ],
})
export class CashRegisterModule {}
