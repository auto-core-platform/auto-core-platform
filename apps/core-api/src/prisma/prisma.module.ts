import { Global, Module } from '@nestjs/common';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from './prisma.service.js';
import { ReadDbService } from './read-db/read-db.service.js';
import { SystemPrismaShutdown } from './system-prisma-shutdown.js';
import { SystemPrismaService } from './system-prisma.service.js';

@Global()
@Module({
  imports: [DashboardRealtimeModule],
  providers: [
    {
      provide: PrismaService,
      useFactory: (dashboardRealtime: DashboardRealtimeService) => {
        return new PrismaService(dashboardRealtime);
      },
      inject: [DashboardRealtimeService],
    },
    SystemPrismaService,
    ReadDbService,
    SystemPrismaShutdown,
    TenantContextService,
    RequestContextService,
    SiteContextService,
    PermissionResolver,
  ],
  exports: [
    PrismaService,
    SystemPrismaService,
    ReadDbService,
    TenantContextService,
    RequestContextService,
    SiteContextService,
    PermissionResolver,
  ],
})
export class PrismaModule {}
