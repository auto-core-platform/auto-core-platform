import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { ScopeContextModule } from '../../auth/scope-context/scope-context.module.js';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { NotificationsModule } from '../../notifications/notifications.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SiteModule } from '../../site/site.module.js';
import { CounterCancellationService } from './counter-cancellation.service.js';
import { CounterPartsController } from './counter-parts.controller.js';
import { CounterPartsService } from './counter-parts.service.js';
import { CounterPickupService } from './counter-pickup.service.js';

@Module({
  imports: [
    PrismaModule,
    InventoryModule,
    ScopeContextModule,
    SiteModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [CounterPartsController],
  providers: [
    CounterPartsService,
    CounterPickupService,
    CounterCancellationService,
  ],
})
export class CounterPartsModule {}
