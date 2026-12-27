import { Module } from '@nestjs/common';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { PartSupplyController } from './part-supply.controller.js';
import { PartSupplyService } from './part-supply.service.js';

@Module({
  imports: [PrismaModule, ScopeContextModule, SiteModule],
  controllers: [PartSupplyController],
  providers: [PartSupplyService],
})
export class PartSupplyModule {}
