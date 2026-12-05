import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { readBearerTokenFromAuthorizationHeader } from '../http/read-bearer-authorization.js';

@Injectable()
export class CronInvokerOidcGuard implements CanActivate {
  private readonly logger = new Logger(CronInvokerOidcGuard.name);
  private readonly client = new OAuth2Client();

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const audience = process.env.CRON_OIDC_AUDIENCE?.trim();
    const invokerEmail = process.env.CRON_INVOKER_SA_EMAIL?.trim();
    if (!audience || !invokerEmail) {
      throw new InternalServerErrorException();
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = readBearerToken(request);
    if (!token) {
      throw new UnauthorizedException();
    }

    try {
      const ticket = await this.client.verifyIdToken({
        idToken: token,
        audience,
      });
      const payload = ticket.getPayload();
      if (payload?.email !== invokerEmail || payload.email_verified !== true) {
        this.logger.warn(
          `Rejected cron OIDC token for route ${cronInvokeRouteForLog(request)}`,
        );
        throw new ForbiddenException();
      }
      return true;
    } catch (error) {
      rethrowHttpException(error);
      this.logger.warn(
        `Invalid cron OIDC token for route ${cronInvokeRouteForLog(request)}`,
      );
      if (isAudienceMismatch(error)) {
        throw new ForbiddenException();
      }
      throw new UnauthorizedException();
    }
  }
}

function readBearerToken(request: Request): string | undefined {
  const raw = request.headers.authorization;
  const header =
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw) && typeof raw[0] === 'string'
        ? raw[0]
        : undefined;
  return readBearerTokenFromAuthorizationHeader(header);
}

function cronInvokeRouteForLog(request: Request): string {
  const path = request.path?.trim();
  if (path) {
    return path;
  }
  const original = request.originalUrl ?? '';
  const queryIndex = original.indexOf('?');
  return queryIndex === -1 ? original : original.slice(0, queryIndex);
}

/**
 * google-auth-library reports a valid token for another audience with a
 * "Wrong recipient, payload audience != requiredAudience" error. If a library
 * upgrade changes that text, such requests fall back to 401 (still rejected);
 * the guard spec covers the expected message.
 */
function isAudienceMismatch(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('Wrong recipient');
}

function rethrowHttpException(error: unknown): void {
  if (
    error instanceof UnauthorizedException ||
    error instanceof ForbiddenException
  ) {
    throw error;
  }
}
