import { Inject, Injectable } from '@nestjs/common';
import type { DashboardGateway } from './dashboard.gateway.js';
import { DASHBOARD_GATEWAY_TOKEN } from './dashboard-realtime.tokens.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import type {
  AuthClaimsUpdatedPayload,
  DashboardEntityUpdatedPayload,
  EmitDashboardEntityUpdatedInput,
  EmitStockTransferUpdatedInput,
  SiteAccessScopeUpdatedPayload,
  SiteContextUpdatedPayload,
} from './dashboard-events.types.js';

@Injectable()
export class DashboardRealtimeService {
  constructor(
    @Inject(DASHBOARD_GATEWAY_TOKEN)
    private readonly dashboardGateway: DashboardGateway,
  ) {}

  emitEntityUpdated(
    tenantId: string,
    input: EmitDashboardEntityUpdatedInput,
  ): void {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    const { techRecipients, ...fields } = input;
    const payload: DashboardEntityUpdatedPayload = {
      ...fields,
      timestamp: new Date().toISOString(),
    };
    this.dashboardGateway.emitEntityUpdated(tenantId, payload, techRecipients);
  }

  emitClaimsUpdated(firebaseUid: string, activeTenantId?: string): void {
    const payload: AuthClaimsUpdatedPayload = {
      reason: 'membership-updated',
      ...(activeTenantId ? { activeTenantId } : {}),
      timestamp: new Date().toISOString(),
    };

    this.dashboardGateway.emitClaimsUpdated(firebaseUid, payload);
  }

  /**
   * Ruling 9/11/37: `site:context_updated` on `user_{firebaseUid}`. Every
   * socket for that user leaves the previous site room and joins the new one
   * (or no site room) before the event is delivered.
   */
  emitSiteContextUpdated(
    firebaseUid: string,
    siteId: string | null,
    tenantId: string,
    options: { tenantSwitched?: boolean } = {},
  ): void {
    const payload: SiteContextUpdatedPayload = {
      siteId,
      ...(options.tenantSwitched ? { switchedTenantId: tenantId } : {}),
      timestamp: new Date().toISOString(),
    };
    void this.dashboardGateway.emitSiteContextUpdated(
      firebaseUid,
      tenantId,
      payload,
    );
  }

  /**
   * Ruling 10/37: `site:access_scope_updated` on `user_{firebaseUid}` whenever
   * a site membership grant/revoke/deactivate (or `TenantMember.is_active =
   * false`) changes the caller's site access, including a site that was not the
   * active site.
   */
  emitSiteAccessScopeUpdated(firebaseUid: string): void {
    const payload: SiteAccessScopeUpdatedPayload = {
      timestamp: new Date().toISOString(),
    };
    this.dashboardGateway.emitSiteAccessScopeUpdated(firebaseUid, payload);
  }

  /**
   * Ruling 36/43: same-GmbH transfer fan-out with per-recipient source-bin
   * redaction. Recipients are resolved by the caller from active memberships.
   */
  emitStockTransferUpdated(
    tenantId: string,
    input: EmitStockTransferUpdatedInput,
  ): Promise<void> {
    return this.dashboardGateway.emitStockTransferUpdated(tenantId, input);
  }
}
