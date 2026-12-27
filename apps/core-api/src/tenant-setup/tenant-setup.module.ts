import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TenantSetupController } from './tenant-setup.controller.js';

@Module({
  imports: [PrismaModule],
  controllers: [TenantSetupController],
})
export class TenantSetupModule {}
