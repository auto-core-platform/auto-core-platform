import { Module } from '@nestjs/common';
import { createEnvFiskalyCredentialResolver } from '../common/fiskaly/fiskaly-credentials.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { CommonModule } from '../common/index.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { BadDebtController } from './bad-debt.controller.js';
import { BadDebtService } from './bad-debt.service.js';
import { InvoiceEvidenceStorage } from './invoice-evidence.storage.js';
import { SettlementService } from './settlement.service.js';
import { CashRegisterModule } from '../cash-register/cash-register.module.js';
import { CreditPayoutWayService } from './credit-payout-way.service.js';
import { CustomerCreditMovementService } from './customer-credit-movement.service.js';
import { TransferPaymentService } from './transfer-payment.service.js';
import { CustomerTransferPaymentService } from './customer-transfer-payment.service.js';
import { CustomerTransferPaymentsController } from './customer-transfer-payments.controller.js';
import {
  SettlementController,
  FiscalReceiptsController,
} from './settlement.controller.js';
import { FiskalySignAtFixtureProvider } from './fiskaly-sign-at-fixture.provider.js';
import type { FiskalySignAtProvider } from './fiskaly-sign-at.types.js';
import { FISKALY_SIGN_AT_PROVIDER } from './fiskaly-sign-at.types.js';
import { FiskalySignAtHttpAdapter } from './fiskaly-sign-at-http.adapter.js';
import { isFiskalySignAtLiveEnabled } from './settlement.constants.js';

export function selectFiskalySignAtProvider(
  fixture: FiskalySignAtProvider,
  http: FiskalySignAtProvider,
): FiskalySignAtProvider {
  if (isFiskalySignAtLiveEnabled()) {
    return http;
  }
  return process.env.NODE_ENV === 'test' ? fixture : http;
}

@Module({
  imports: [
    PrismaModule,
    SiteModule,
    CommonModule,
    DashboardRealtimeModule,
    CashRegisterModule,
  ],
  controllers: [
    SettlementController,
    BadDebtController,
    FiscalReceiptsController,
    CustomerTransferPaymentsController,
  ],
  providers: [
    SettlementService,
    BadDebtService,
    InvoiceEvidenceStorage,
    TransferPaymentService,
    CustomerTransferPaymentService,
    CustomerCreditMovementService,
    CreditPayoutWayService,
    FiskalySignAtFixtureProvider,
    {
      provide: FiskalySignAtHttpAdapter,
      useFactory: () =>
        new FiskalySignAtHttpAdapter(createEnvFiskalyCredentialResolver()),
    },
    {
      provide: FISKALY_SIGN_AT_PROVIDER,
      useFactory: (
        fixture: FiskalySignAtFixtureProvider,
        http: FiskalySignAtHttpAdapter,
      ) => selectFiskalySignAtProvider(fixture, http),
      inject: [FiskalySignAtFixtureProvider, FiskalySignAtHttpAdapter],
    },
  ],
  exports: [SettlementService, FiskalySignAtFixtureProvider],
})
export class SettlementModule {}
