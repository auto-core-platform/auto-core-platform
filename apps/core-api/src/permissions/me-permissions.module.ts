import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { MePermissionsController } from './me-permissions.controller.js';

@Module({
  imports: [PrismaModule],
  controllers: [MePermissionsController],
})
export class MePermissionsModule {}
