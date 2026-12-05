import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { ScannerPrincipal } from './scanner-principal.js';

export type ScannerRequestOutcome = 'EXECUTED' | 'REFUSED' | 'FAILED';

export function outcomeForScannerStatus(
  httpStatus: number,
  reason: string | null,
): ScannerRequestOutcome {
  if (reason || httpStatus === 401 || httpStatus === 429) {
    return 'REFUSED';
  }
  return httpStatus < 400 ? 'EXECUTED' : 'FAILED';
}

/**
 * Writes one `ScannerRequestLog` row per request of an identified integration (ADR-0044 section 2, ADR-0026
 * audit pattern): operation, installation, user link, site, outcome, status code and latency.
 * It takes no body, headers or secrets, so none can reach the log.
 */
@Injectable()
export class ScannerRequestLogService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    principal: ScannerPrincipal,
    httpStatus: number,
    now: number = Date.now(),
  ): Promise<void> {
    const { log } = principal;
    await this.prisma.scannerRequestLog.create({
      data: {
        tenant_id: principal.tenantId,
        integration_id: principal.integrationId,
        scanner_installation_id: log.installationRowId,
        user_link_id: log.userLinkId,
        site_id: log.siteId,
        operation: log.operation ?? 'unknown',
        outcome: outcomeForScannerStatus(httpStatus, log.reason),
        status_code: httpStatus,
        reason: log.reason,
        latency_ms: Math.max(0, Math.round(now - principal.startedAt)),
      },
    });
  }
}
