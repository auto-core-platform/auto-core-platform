import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LegacyOpenItemClosureService } from './legacy-open-item-closure.service.js';
import { LegacyOpenItemController } from './legacy-open-item.controller.js';
import { LegacyOpenItemService } from './legacy-open-item.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [LegacyOpenItemController],
  providers: [LegacyOpenItemService, LegacyOpenItemClosureService],
})
export class LegacyOpenItemModule {}
