import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LegacyOpenItemController } from './legacy-open-item.controller.js';
import { LegacyOpenItemService } from './legacy-open-item.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [LegacyOpenItemController],
  providers: [LegacyOpenItemService],
})
export class LegacyOpenItemModule {}
