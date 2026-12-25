import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AustrianRegisterService } from './austria/austrian-register.service.js';
import { AUSTRIAN_SETUP_PROVIDER } from './austria/austrian-setup.types.js';
import { FiscalProviderAccountService } from './austria/fiscal-provider-account.service.js';
import { FiskalyAtSetupAdapter } from './austria/fiskaly-at-setup.adapter.js';
import { CashRegisterController } from './cash-register.controller.js';
import { CashRegisterService } from './cash-register.service.js';

@Module({
  imports: [PrismaModule, CommonModule],
  controllers: [CashRegisterController],
  providers: [
    CashRegisterService,
    AustrianRegisterService,
    FiscalProviderAccountService,
    {
      provide: AUSTRIAN_SETUP_PROVIDER,
      useFactory: () => new FiskalyAtSetupAdapter(),
    },
  ],
})
export class CashRegisterModule {}
