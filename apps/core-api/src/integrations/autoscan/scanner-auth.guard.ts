import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { ScannerAuthService } from './scanner-auth.service.js';
import { parseScannerUsername } from './scanner-credentials.js';
import type { ScannerPrincipal } from './scanner-principal.js';
import { ScannerRequestLogService } from './scanner-request-log.service.js';

/**
 * Request shape for scanner routes. `scannerAuthenticationToken` is the `AuthenticationToken` guid from the
 * autoscan body. The SOAP adapter (AS-1b) reads it from the parsed body before this guard runs; the guard never
 * parses a body itself.
 */
export type ScannerRequest = Request & {
  scannerAuthenticationToken?: string;
  /** Set by the SOAP adapter for `GetHealth` only: the Basic credentials alone authenticate it. */
  scannerBasicOnly?: boolean;
  /** Set only for `GetHealth` when the database failed during authentication: the adapter answers `Unhealthy`. */
  scannerDbUnavailable?: boolean;
  scannerPrincipal?: ScannerPrincipal;
};

const BASIC_PREFIX = 'Basic ';
const UNAUTHORIZED_LOG_WINDOW_MS = 60_000;
const MAX_UNAUTHORIZED_LOGS_PER_WINDOW = 15;
const MAX_UNAUTHORIZED_LOG_KEYS = 2_000;

/**
 * Route guard of the scanner endpoint (ADR-0044 section 2). The route is `@Public()` for the session guard, so
 * a session cookie never authenticates it and there is no fallback to the session user or site.
 *
 * Basic credentials and the AuthenticationToken must both match one active integration (constant time). The
 * tenant comes only from that integration. Order: unknown or mismatching secret (401), revoked (401), budget
 * (429). Every request of a known integration that reaches the guard leaves one request-log row; bodies the SOAP
 * middleware rejects (413, 400) never reach it and leave none. Repeated 401 log writes are capped per integration.
 */
@Injectable()
export class ScannerAuthGuard implements CanActivate {
  private readonly unauthorizedLogWindows = new Map<
    string,
    { count: number; expiresAt: number }
  >();

  constructor(
    private readonly auth: ScannerAuthService,
    private readonly tenantContext: TenantContextService,
    private readonly requestLog: ScannerRequestLogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ScannerRequest>();
    try {
      return await this.authenticate(context);
    } catch (error) {
      // GetHealth is a monitoring call: a database failure is its `Unhealthy` answer, not a fault. Only that
      // fact is exposed, nothing about the caller or the tenant.
      if (request.scannerBasicOnly && !(error instanceof HttpException)) {
        request.scannerPrincipal = undefined;
        request.scannerDbUnavailable = true;
        return true;
      }
      throw error;
    }
  }

  private async authenticate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<ScannerRequest>();
    const now = new Date();
    const basic = readBasicCredentials(request.headers.authorization);
    const token = request.scannerAuthenticationToken;
    const claimedTenantId = basic && parseScannerUsername(basic.username);
    if (!basic || !claimedTenantId || (!token && !request.scannerBasicOnly)) {
      throw new UnauthorizedException();
    }
    // Scopes the integration lookup to the claimed tenant. The matched row's tenant replaces it below.
    this.setTenant(claimedTenantId, 'unverified');

    const result = await this.auth.verify(
      {
        basicUsername: basic.username,
        accessKey: basic.password,
        authenticationToken: token,
      },
      now.getTime(),
    );
    const { principal } = result;
    if (!principal) {
      throw new UnauthorizedException();
    }
    this.setTenant(principal.tenantId, principal.integrationId);
    request.scannerPrincipal = principal;

    if (result.status !== 'ok') {
      principal.log.reason = 'unauthorized';
      if (this.shouldRecordUnauthorizedLog(principal.integrationId, now)) {
        await this.requestLog.record(principal, HttpStatus.UNAUTHORIZED);
      }
      throw new UnauthorizedException();
    }

    const decision = await this.auth.consumeRateLimit(principal, now);
    if (!decision.allowed) {
      http
        .getResponse<Response>()
        .setHeader('Retry-After', String(decision.retryAfterSeconds));
      principal.log.reason = 'rate_limited';
      await this.requestLog.record(principal, HttpStatus.TOO_MANY_REQUESTS);
      throw new HttpException(
        'Too many requests.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.auth.touchLastUsed(principal, now);
    return true;
  }

  private setTenant(tenantId: string, integrationId: string): void {
    this.tenantContext.setAuthenticatedUser({
      userId: `scanner:${integrationId}`,
      email: '',
      tenantId,
      role: 'SCANNER',
      servicePrincipal: { kind: 'scanner', integrationId },
    });
  }

  private shouldRecordUnauthorizedLog(
    integrationId: string,
    now: Date,
  ): boolean {
    const nowMs = now.getTime();
    const existing = this.unauthorizedLogWindows.get(integrationId);
    if (existing && existing.expiresAt > nowMs) {
      if (existing.count >= MAX_UNAUTHORIZED_LOGS_PER_WINDOW) {
        return false;
      }
      existing.count += 1;
      return true;
    }
    if (this.unauthorizedLogWindows.size >= MAX_UNAUTHORIZED_LOG_KEYS) {
      for (const [key, entry] of this.unauthorizedLogWindows) {
        if (entry.expiresAt <= nowMs) {
          this.unauthorizedLogWindows.delete(key);
        }
      }
      if (this.unauthorizedLogWindows.size >= MAX_UNAUTHORIZED_LOG_KEYS) {
        const oldestKey = this.unauthorizedLogWindows.keys().next().value;
        if (oldestKey !== undefined) {
          this.unauthorizedLogWindows.delete(oldestKey);
        }
      }
    }
    this.unauthorizedLogWindows.set(integrationId, {
      count: 1,
      expiresAt: nowMs + UNAUTHORIZED_LOG_WINDOW_MS,
    });
    return true;
  }
}

function readBasicCredentials(
  authorization: string | undefined,
): { username: string; password: string } | undefined {
  if (!authorization?.startsWith(BASIC_PREFIX)) {
    return undefined;
  }
  const decoded = Buffer.from(
    authorization.slice(BASIC_PREFIX.length).trim(),
    'base64',
  ).toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator <= 0) {
    return undefined;
  }
  return {
    username: decoded.slice(0, separator),
    password: decoded.slice(separator + 1),
  };
}
