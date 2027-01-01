import { randomBytes } from 'node:crypto';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getFirebaseAdminAuth } from './firebase-admin.js';
import { getFirebaseErrorCode } from '../tenant-member/tenant-member.firebase.js';
import { throwMappedFirebaseVerifyError } from './scope-context/scope-context-idp-firebase-errors.js';
import { extractBearerTokenFromHeader } from './bearer-authorization.js';
import { SessionLineageGate } from './scope-context/session-lineage-gate.service.js';
import { AuthSessionService } from './auth-session.service.js';
import type {
  AuthenticatedUser,
  TenantAuthenticatedUser,
} from './types/authenticated-user.js';

type AuthClaims = {
  sub: string;
  email: string;
  emailVerified?: boolean;
  tenantId?: string;
  role?: string;
  platformRole?: string;
  iss?: string;
  auth_time?: number;
};

type AuthenticateBearerTokenOptions = {
  allowPlatformAdmin?: boolean;
  /** AUT-3220: set for writes, so a locked active tenant fails the request instead of switching tenant. */
  pinActiveTenant?: boolean;
  /** S28: check Firebase revocation status (used on WebSocket handshakes). */
  checkRevoked?: boolean;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly testJwtSecret =
    process.env.NODE_ENV === 'test'
      ? process.env.TEST_JWT_SECRET || randomBytes(32).toString('hex')
      : undefined;

  constructor(
    private readonly authSessionService: AuthSessionService,
    private readonly jwtService: JwtService,
    private readonly lineageGate: SessionLineageGate,
  ) {}

  async authenticateBearerToken(
    authorizationHeader?: string,
  ): Promise<TenantAuthenticatedUser>;
  async authenticateBearerToken(
    authorizationHeader: string | undefined,
    options: {
      allowPlatformAdmin: true;
      pinActiveTenant?: boolean;
      checkRevoked?: boolean;
    },
  ): Promise<AuthenticatedUser>;
  async authenticateBearerToken(
    authorizationHeader: string | undefined,
    options: { pinActiveTenant?: boolean; checkRevoked?: boolean },
  ): Promise<TenantAuthenticatedUser>;
  async authenticateBearerToken(
    authorizationHeader?: string,
    options: AuthenticateBearerTokenOptions = {},
  ): Promise<AuthenticatedUser> {
    const token = extractBearerTokenFromHeader(authorizationHeader);
    const claims = await this.verifyToken(token, options.checkRevoked === true);
    const tenantUser = await this.authSessionService.resolveTenantUser(
      claims,
      ...(options.pinActiveTenant ? [{ pinActiveTenant: true }] : []),
    );

    if (tenantUser) {
      // AUT-2746: a logout ends the token's sign-in lineage; REST, MCP and socket handshakes all pass here.
      await this.lineageGate.assertNotEnded(
        tenantUser.tenantId,
        claims.sub,
        claims.auth_time,
      );
      return tenantUser;
    }

    if (options.allowPlatformAdmin) {
      const platformAdmin =
        await this.authSessionService.resolvePlatformAdmin(claims);

      if (platformAdmin) {
        return platformAdmin;
      }
    }

    throw await this.authSessionService.noTenantSessionError(claims);
  }

  /**
   * AUT-4434: the subject of a correctly signed token, without any account lookup. Rate limits run
   * before authentication and use it as their key; undefined counts the caller by address.
   */
  async verifiedTokenSubject(
    authorizationHeader?: string,
  ): Promise<string | undefined> {
    try {
      const token = extractBearerTokenFromHeader(authorizationHeader);
      return (await this.verifyToken(token)).sub;
    } catch {
      return undefined;
    }
  }

  createTestToken(overrides: Partial<AuthClaims> = {}): string {
    if (!this.testJwtSecret) {
      throw new Error('Test tokens can only be created in test environment.');
    }

    return this.jwtService.sign(
      {
        sub: 'e2e-user-id',
        email: 'e2e@example.com',
        tenantId: 'e2e-tenant-id',
        role: 'ADMIN',
        iss: 'local-test-fixture',
        emailVerified: true,
        auth_time: Math.floor(Date.now() / 1000),
        ...overrides,
      },
      { secret: this.testJwtSecret },
    );
  }

  private async verifyToken(
    token: string,
    checkRevoked = false,
  ): Promise<AuthClaims> {
    if (process.env.NODE_ENV === 'test') {
      const payload = await this.verifyTestToken(token);

      if (payload) {
        return this.assertClaims(payload);
      }

      // Fall through to Firebase verification so auth-specific tests can still
      // exercise rejection paths with non-fixture tokens.
    }

    try {
      const decoded = checkRevoked
        ? await getFirebaseAdminAuth().verifyIdToken(token, true)
        : await getFirebaseAdminAuth().verifyIdToken(token);
      return this.assertClaims(this.mapFirebaseClaims(decoded));
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      try {
        throwMappedFirebaseVerifyError(error);
      } catch (mapped) {
        if (mapped instanceof ServiceUnavailableException) {
          this.logVerifyFailure(error);
        }
        throw mapped;
      }
    }
  }

  // Never log the token; only the error code and message.
  private logVerifyFailure(error: unknown): void {
    const code = getFirebaseErrorCode(error) ?? 'unknown';
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(
      `Firebase token verification failed (${code}): ${message}`,
    );
  }

  private async verifyTestToken(
    token: string,
  ): Promise<AuthClaims | undefined> {
    if (!this.testJwtSecret) {
      return undefined;
    }

    try {
      return await this.jwtService.verifyAsync<AuthClaims>(token, {
        secret: this.testJwtSecret,
      });
    } catch {
      return undefined;
    }
  }

  private assertClaims(payload: Partial<AuthClaims>): AuthClaims {
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
      throw new UnauthorizedException(
        'Bearer token is missing one or more required claims.',
      );
    }

    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.emailVerified === true,
      tenantId:
        typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
      role: typeof payload.role === 'string' ? payload.role : undefined,
      platformRole:
        typeof payload.platformRole === 'string'
          ? payload.platformRole
          : undefined,
      iss: payload.iss,
      auth_time:
        typeof payload.auth_time === 'number' ? payload.auth_time : undefined,
    };
  }

  private mapFirebaseClaims(decoded: DecodedIdToken): Partial<AuthClaims> {
    const tenantId =
      typeof decoded.tenantId === 'string'
        ? decoded.tenantId
        : typeof decoded.tenant_id === 'string'
          ? decoded.tenant_id
          : undefined;

    const role =
      typeof decoded.role === 'string'
        ? decoded.role
        : typeof decoded.roles === 'string'
          ? decoded.roles
          : undefined;

    const platformRole =
      typeof decoded.platformRole === 'string'
        ? decoded.platformRole
        : typeof decoded.platform_role === 'string'
          ? decoded.platform_role
          : undefined;

    return {
      sub: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified === true,
      tenantId,
      role,
      platformRole,
      iss: decoded.iss,
      auth_time:
        typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined,
    };
  }
}
