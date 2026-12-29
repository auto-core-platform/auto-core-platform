import { Module } from '@nestjs/common';
import { CashRegisterModule } from '../../cash-register/cash-register.module.js';
import { CommonModule } from '../../common/common.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { WorkshopOrderCheckoutController } from './workshop-order-checkout.controller.js';
import { WorkshopOrderCheckoutService } from './workshop-order-checkout.service.js';

/** AUT-4738: the read side of "Abrechnen und kassieren" on a workshop order. */
@Module({
  imports: [PrismaModule, CommonModule, CashRegisterModule],
  controllers: [WorkshopOrderCheckoutController],
  providers: [WorkshopOrderCheckoutService],
})
export class WorkshopOrderCheckoutModule {}
