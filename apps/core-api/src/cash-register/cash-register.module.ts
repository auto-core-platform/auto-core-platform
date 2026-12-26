import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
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
import { FiskalySignDeAdapter } from './germany/fiskaly-sign-de.adapter.js';
import { GERMAN_TSE_PROVIDER } from './germany/german-tse.types.js';

@Module({
  imports: [PrismaModule, CommonModule],
  controllers: [
    CashRegisterController,
    CashRegisterAccessController,
    CashRegisterActionsController,
  ],
  providers: [
    CashRegisterService,
    CashRegisterSiteService,
    CashRegisterSettingsService,
    CashActorService,
    CashAuthorizationService,
    AustrianRegisterService,
    FiscalProviderAccountService,
    RegisterExportService,
    RegisterDutiesService,
    {
      provide: AUSTRIAN_SETUP_PROVIDER,
      useFactory: () => new FiskalyAtSetupAdapter(),
    },
    {
      provide: GERMAN_TSE_PROVIDER,
      useFactory: () => new FiskalySignDeAdapter(),
    },
  ],
})
export class CashRegisterModule {}
