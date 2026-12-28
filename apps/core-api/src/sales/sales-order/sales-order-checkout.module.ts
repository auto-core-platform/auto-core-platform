import { Module } from '@nestjs/common';
import { CashRegisterModule } from '../../cash-register/cash-register.module.js';
import { CommonModule } from '../../common/common.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SalesOrderCheckoutController } from './sales-order-checkout.controller.js';
import { SalesOrderCheckoutService } from './sales-order-checkout.service.js';

/** AUT-4731: the read side of "Kassieren" on a sales order. */
@Module({
  imports: [PrismaModule, CommonModule, CashRegisterModule],
  controllers: [SalesOrderCheckoutController],
  providers: [SalesOrderCheckoutService],
})
export class SalesOrderCheckoutModule {}
