import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import * as crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { readBearerTokenFromAuthorizationHeader } from '../http/read-bearer-authorization.js';
import { redactRequestPath } from '../logging/redact-request-path.js';
import { resolveCloudTasksOidcAudience } from '../services/cloud-tasks.urls.js';

function formatSafeRoute(request: Request): string {
  const pathOnly = (request.originalUrl ?? request.url ?? '').split(
    /[?#]/,
    1,
  )[0];
  return redactRequestPath(pathOnly ?? '');
}

@Injectable()
export class CloudTasksWorkerGuard implements CanActivate {
  private readonly logger = new Logger(CloudTasksWorkerGuard.name);
  private readonly oidcClient = new OAuth2Client();

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const secret = process.env.CLOUD_TASKS_WORKER_SECRET;
    if (!secret) {
      throw new InternalServerErrorException();
    }

    const request = context.switchToHttp().getRequest<Request>();
    const rawHeader = request.headers['x-cloud-tasks-secret'];
    const headerToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const providedSecret = typeof headerToken === 'string' ? headerToken : '';

    // Hash on every request so secret rotation takes effect immediately (S17).
    const expectedHash = crypto.createHash('sha256').update(secret).digest();
    const providedHash = crypto
      .createHash('sha256')
      .update(providedSecret)
      .digest();

    if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
      this.logger.warn(
        `Invalid Cloud Tasks worker secret attempt for route: ${formatSafeRoute(request)}`,
      );
      throw new UnauthorizedException('Unauthorized');
    }

    if (this.shouldEnforceOidc()) {
      await this.verifyOidcToken(request);
    }

    return true;
  }

  private shouldEnforceOidc(): boolean {
    if (process.env.CLOUD_TASKS_OIDC_ENFORCED === 'true') {
      return true;
    }
    return (
      process.env.NODE_ENV === 'production' &&
      Boolean(process.env.CLOUD_TASKS_INVOKER_SA?.trim())
    );
  }

  private async verifyOidcToken(request: Request): Promise<void> {
    const { invokerEmail, audience } = this.expectedOidcIdentity();
    const token = readBearerTokenFromAuthorizationHeader(
      request.headers.authorization,
    );
    if (!token) {
      throw new UnauthorizedException('Unauthorized');
    }

    const payload = await this.readOidcPayload(token, audience, request);
    if (payload?.email !== invokerEmail || payload.email_verified !== true) {
      this.logger.warn(
        `Rejected Cloud Tasks OIDC token for route: ${formatSafeRoute(request)}`,
      );
      throw new ForbiddenException();
    }
  }

  private expectedOidcIdentity(): { invokerEmail: string; audience: string } {
    const invokerEmail = process.env.CLOUD_TASKS_INVOKER_SA?.trim();
    const audience =
      process.env.CLOUD_TASKS_OIDC_AUDIENCE?.trim() || this.targetAudience();
    if (!invokerEmail || !audience) {
      throw new InternalServerErrorException();
    }
    return { invokerEmail, audience };
  }

  private targetAudience(): string {
    const targetBaseUrl =
      process.env.CLOUD_TASKS_NOTIFICATION_TARGET_BASE_URL?.trim() ||
      process.env.CLOUD_TASKS_TARGET_BASE_URL?.trim();
    return targetBaseUrl ? resolveCloudTasksOidcAudience(targetBaseUrl) : '';
  }

  private async readOidcPayload(
    idToken: string,
    audience: string,
    request: Request,
  ) {
    try {
      const ticket = await this.oidcClient.verifyIdToken({ idToken, audience });
      return ticket.getPayload();
    } catch (error) {
      this.logger.warn(
        `Invalid Cloud Tasks OIDC token for route: ${formatSafeRoute(request)}`,
      );
      if (
        error instanceof Error &&
        error.message.startsWith('Wrong recipient')
      ) {
        throw new ForbiddenException();
      }
      throw new UnauthorizedException('Unauthorized');
    }
  }
}
