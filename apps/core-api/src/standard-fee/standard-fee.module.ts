import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StandardFeeController } from './standard-fee.controller.js';
import { StandardFeeService } from './standard-fee.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [StandardFeeController],
  providers: [StandardFeeService],
})
export class StandardFeeModule {}
