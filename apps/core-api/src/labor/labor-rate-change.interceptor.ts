import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { from, type Observable, switchMap } from 'rxjs';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { applyDueLaborRates } from './labor-rate-change.helpers.js';

/**
 * AUT-3443: before a tenant's request is handled, planned hourly rates that are due are applied.
 * Orders, search, packages and MCP tools all read the rate columns, so none of them can price with
 * the old rate on or after the cutover day.
 */
@Injectable()
export class LaborRateChangeInterceptor implements NestInterceptor {
  private readonly logger = new Logger(LaborRateChangeInterceptor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const tenantId = this.tenantContext.getAuthenticatedUser()?.tenantId;
    if (!tenantId) return next.handle();
    return from(this.apply(tenantId)).pipe(switchMap(() => next.handle()));
  }

  private async apply(tenantId: string): Promise<void> {
    try {
      await applyDueLaborRates(this.prisma, tenantId, siteDay(new Date()));
    } catch (error) {
      // A failure here must not take down unrelated requests; the next one retries.
      this.logger.error('Applying planned labor rates failed', error);
    }
  }
}
