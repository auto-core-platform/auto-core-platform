import { Global, Module, forwardRef } from '@nestjs/common';
import { DashboardGateway } from './dashboard.gateway.js';
import { DashboardRealtimeService } from './dashboard-realtime.service.js';
import { EstimateRealtimeService } from './estimate-realtime.service.js';
import { AuthModule } from '../auth/auth.module.js';
import {
  DASHBOARD_GATEWAY_TOKEN,
  DASHBOARD_REALTIME_SERVICE_TOKEN,
} from './dashboard-realtime.tokens.js';

@Global()
@Module({
  imports: [forwardRef(() => AuthModule)],
  providers: [
    DashboardGateway,
    { provide: DASHBOARD_GATEWAY_TOKEN, useExisting: DashboardGateway },
    DashboardRealtimeService,
    EstimateRealtimeService,
    {
      provide: DASHBOARD_REALTIME_SERVICE_TOKEN,
      useExisting: DashboardRealtimeService,
    },
  ],
  exports: [
    DashboardRealtimeService,
    EstimateRealtimeService,
    // AUT-3221: AuthSessionService injects by token; without this export a tenant switch emitted nothing.
    DASHBOARD_REALTIME_SERVICE_TOKEN,
  ],
})
export class DashboardRealtimeModule {}
