import {
  CanActivate,
  ExecutionContext,
  Injectable,
  type Type,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_PLATFORM_ADMIN_KEY } from '../common/decorators/allow-platform-admin.decorator.js';
import { MECHANIC_ACCESSIBLE_KEY } from '../common/decorators/mechanic-accessible.decorator.js';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertLegacySessionAccess } from '../permissions/legacy-session-access.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { isSessionRoute, READ_METHODS } from './tenant-context-write.guard.js';
import { AuthService } from './auth.service.js';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from './types/authenticated-user.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const allowPlatformAdmin =
      this.reflector.getAllAndOverride<boolean>(ALLOW_PLATFORM_ADMIN_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? false;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();

    // AUT-411: ApiKeyAuthGuard already verified this tenant API key, its scope and its budget (ADR-0026).
    // The Firebase token path must not run for it, and it never reaches the session role checks below.
    if (isApiKeyPrincipal(request.user)) {
      return true;
    }

    // Session routes (tenant switch, handshake, logout) are how a user recovers from a locked tenant: never pinned.
    const pinActiveTenant =
      !READ_METHODS.has(request.method.toUpperCase()) &&
      !isSessionRoute(request);
    request.user = allowPlatformAdmin
      ? await this.authService.authenticateBearerToken(
          request.headers.authorization,
          { allowPlatformAdmin: true, pinActiveTenant },
        )
      : await this.authService.authenticateBearerToken(
          request.headers.authorization,
          { pinActiveTenant },
        );

    if (request.user.tenantId) {
      this.tenantContext.setAuthenticatedUser(request.user);
    }

    assertLegacySessionAccess(
      request.user.role,
      request,
      () => this.hasMechanicRouteAuthorization(context),
      () =>
        OPERATION_TABLE[
          `${context.getClass().name}.${context.getHandler().name}`
        ],
    );
    return true;
  }

  private hasMechanicRouteAuthorization(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    return (
      this.reflector
        .getAllAndMerge<Type<CanActivate>[]>(GUARDS_METADATA, targets)
        .includes(PermissionGuard) ||
      this.reflector.getAllAndOverride<boolean>(
        MECHANIC_ACCESSIBLE_KEY,
        targets,
      ) === true
    );
  }
}
