import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { from, type Observable, switchMap } from 'rxjs';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LaborRateChangeApplier } from './labor-rate-change.applier.js';

/**
 * AUT-3443: before a tenant's request is handled, planned hourly rates that are due are applied,
 * so the readers of the rate columns need no change. `/mcp` is public and learns its tenant only
 * inside the handler, so `McpController` calls the applier itself.
 */
@Injectable()
export class LaborRateChangeInterceptor implements NestInterceptor {
  constructor(
    private readonly applier: LaborRateChangeApplier,
    private readonly tenantContext: TenantContextService,
  ) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const tenantId = this.tenantContext.getAuthenticatedUser()?.tenantId;
    if (!tenantId) return next.handle();
    return from(this.applier.applyFor(tenantId)).pipe(
      switchMap(() => next.handle()),
    );
  }
}
