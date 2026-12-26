import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CashActorService } from './cash-actor.service.js';
import { CashAuthorizationService } from './cash-authorization.service.js';
import { CashRegisterAccessController } from './cash-register-access.controller.js';
import { CashRegisterActionsController } from './cash-register-actions.controller.js';
import { CashRegisterSettingsService } from './cash-register-settings.service.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
import { CashRegisterController } from './cash-register.controller.js';
import { CashRegisterService } from './cash-register.service.js';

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
  ],
})
export class CashRegisterModule {}
