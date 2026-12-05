import { Injectable } from '@nestjs/common';
import { resolveApiKeyPepper } from '../../public-api/api-keys/api-key-pepper.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  SCANNER_HASH_VERSION,
  verifyScannerCredentials,
} from './scanner-credentials.js';
import { consumeRateWindow, type RateWindowDecision } from './rate-window.js';
import {
  ScannerLookupService,
  type ScannerVerificationRow,
} from './scanner-lookup.service.js';
import {
  createLogContext,
  type ScannerPrincipal,
} from './scanner-principal.js';

const LAST_USED_THROTTLE_MS = 5 * 60_000;

export type ScannerSecrets = {
  basicUsername: string;
  accessKey: string;
  /** Absent only for `GetHealth`, which authenticates with the Basic credentials alone. */
  authenticationToken?: string;
};

/** `principal` is set whenever the Basic username named a live integration, so a refusal can still be logged. */
export type ScannerAuthResult = {
  status: 'ok' | 'revoked' | 'invalid';
  principal: ScannerPrincipal | null;
};

export type ScannerRateDecision = {
  allowed: boolean;
  retryAfterSeconds: number;
};

/**
 * Verifies the two scanner secrets and enforces the per-integration budget (ADR-0044 section 2).
 * Every failure to verify is the same 401 with no detail; the tenant comes only from the matched integration.
 */
@Injectable()
export class ScannerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookup: ScannerLookupService,
  ) {}

  async verify(
    secrets: ScannerSecrets,
    now: number,
  ): Promise<ScannerAuthResult> {
    const row = await this.lookup.findForVerification(secrets.basicUsername);
    const matched = await this.secretsMatch(row, secrets);
    if (!row || !row.tenant.is_active) {
      return { status: 'invalid', principal: null };
    }

    const principal = toPrincipal(row, now);
    if (!matched) {
      return { status: 'invalid', principal };
    }
    return { status: row.revoked_at ? 'revoked' : 'ok', principal };
  }

  /** Both secrets, always checked, also against a decoy when the row is missing (constant time). */
  private async secretsMatch(
    row: ScannerVerificationRow | null,
    secrets: ScannerSecrets,
  ): Promise<boolean> {
    const pepper = resolveApiKeyPepper();
    if (!pepper) {
      return false;
    }
    const matched = await verifyScannerCredentials(
      row?.id ?? '',
      secrets,
      row
        ? { accessKeyHash: row.access_key_hash, tokenHash: row.token_hash }
        : null,
      pepper,
    );
    return matched && row?.hash_version === SCANNER_HASH_VERSION;
  }

  /** The request budget of the integration, in the same tenant-scoped fixed window as ADR-0026. */
  consumeRateLimit(
    principal: ScannerPrincipal,
    now: Date,
  ): Promise<RateWindowDecision> {
    const scope = {
      id: principal.integrationId,
      tenant_id: principal.tenantId,
    };
    const table = this.prisma.scannerIntegration;
    return consumeRateWindow(
      {
        countInWindow: async (at, budget) =>
          (
            await table.updateMany({
              where: {
                ...scope,
                rate_window_expires_at: { gt: at },
                rate_window_count: { lt: budget },
              },
              data: { rate_window_count: { increment: 1 } },
            })
          ).count === 1,
        openWindow: async (at, expiresAt) =>
          (
            await table.updateMany({
              where: {
                ...scope,
                OR: [
                  { rate_window_expires_at: null },
                  { rate_window_expires_at: { lte: at } },
                ],
              },
              data: { rate_window_count: 1, rate_window_expires_at: expiresAt },
            })
          ).count === 1,
        windowEnd: async () =>
          (
            await table.findFirst({
              where: scope,
              select: { rate_window_expires_at: true },
            })
          )?.rate_window_expires_at ?? null,
      },
      principal.requestBudgetPerMinute,
      now,
    );
  }

  async touchLastUsed(principal: ScannerPrincipal, now: Date): Promise<void> {
    await this.prisma.scannerIntegration.updateMany({
      where: {
        id: principal.integrationId,
        tenant_id: principal.tenantId,
        revoked_at: null,
        OR: [
          { last_used_at: null },
          {
            last_used_at: {
              lt: new Date(now.getTime() - LAST_USED_THROTTLE_MS),
            },
          },
        ],
      },
      data: { last_used_at: now },
    });
  }
}

function toPrincipal(
  row: ScannerVerificationRow,
  startedAt: number,
): ScannerPrincipal {
  return {
    integrationId: row.id,
    tenantId: row.tenant_id,
    enabledModules: row.enabled_modules,
    anonymousReads: row.anonymous_reads,
    requestBudgetPerMinute: row.request_budget_per_minute,
    startedAt,
    log: createLogContext(),
  };
}
