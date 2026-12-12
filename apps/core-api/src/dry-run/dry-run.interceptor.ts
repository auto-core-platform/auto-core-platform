import {
  Injectable,
  type NestInterceptor,
  type ExecutionContext,
  type CallHandler,
  BadRequestException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Observable, from, firstValueFrom, throwError } from 'rxjs';
import type { Request, Response } from 'express';
import {
  getHttpRequestResponse,
  passthroughUnlessHttpContext,
} from '../common/nest/http-execution-context.js';
import { parseDryRunFlag } from './dry-run-flag.js';
import { DryRunService } from './dry-run.service.js';
import {
  DRY_RUN_SUPPORTED_KEY,
  DRY_RUN_REFUSED_KEY,
  DRY_RUN_SELF_HANDLED_KEY,
  DRY_RUN_NOT_SUPPORTED,
  DRY_RUN_HEADER,
  DRY_RUN_QUERY_PARAM,
  DRY_RUN_FLAG_INVALID,
} from './dry-run.constants.js';

interface HeaderSettableResponse {
  setHeader?(name: string, value: string): void;
  header?(name: string, value: string): void;
}

@Injectable()
export class DryRunInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly dryRunService: DryRunService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const nonHttp = passthroughUnlessHttpContext(context, next);
    if (nonHttp) {
      return nonHttp;
    }

    const { request } = getHttpRequestResponse(context);

    let isDryRunRequested: boolean;
    try {
      isDryRunRequested = this.isDryRunRequested(request);
    } catch (err) {
      return throwError(() => err);
    }

    if (!isDryRunRequested || this.isSelfHandled(context)) {
      return next.handle();
    }

    return from(this.handleDryRun(context, next));
  }

  /** A handler that runs dry runs itself (DryRunSelfHandled) is not wrapped in a rollback transaction. */
  private isSelfHandled(context: ExecutionContext): boolean {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(DRY_RUN_SELF_HANDLED_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
  }

  /**
   * Fail-closed: an invalid or contradictory flag (query vs. header) is rejected
   * instead of silently running the real write.
   */
  private isDryRunRequested(request: Request | undefined): boolean {
    if (!request) return false;
    const queryRaw: unknown = request.query?.[DRY_RUN_QUERY_PARAM];
    const headerRaw: unknown = request.headers?.['x-dry-run'];
    const queryFlag = parseDryRunFlag(queryRaw);
    const headerFlag = parseDryRunFlag(headerRaw);

    const conflict =
      (queryFlag === 'on' && headerRaw !== undefined && headerFlag === 'off') ||
      (headerFlag === 'on' && queryRaw !== undefined && queryFlag === 'off');
    if (queryFlag === 'invalid' || headerFlag === 'invalid' || conflict) {
      throw new BadRequestException({
        message: DRY_RUN_FLAG_INVALID,
        code: DRY_RUN_FLAG_INVALID,
      });
    }
    return queryFlag === 'on' || headerFlag === 'on';
  }

  private async handleDryRun(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<unknown> {
    const isRefused = Boolean(
      this.reflector.getAllAndOverride<unknown>(DRY_RUN_REFUSED_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );

    const isSupported = Boolean(
      this.reflector.getAllAndOverride<boolean>(DRY_RUN_SUPPORTED_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );

    if (isRefused || !isSupported) {
      throw new BadRequestException({
        message: DRY_RUN_NOT_SUPPORTED,
        code: DRY_RUN_NOT_SUPPORTED,
      });
    }

    const { result, wouldChange } =
      await this.dryRunService.executeInRollbackTransaction<unknown>(() =>
        firstValueFrom(next.handle()),
      );

    const http = context.switchToHttp();
    const response = http.getResponse<HeaderSettableResponse>();
    if (typeof response?.setHeader === 'function') {
      response.setHeader(DRY_RUN_HEADER, 'true');
    } else if (typeof response?.header === 'function') {
      response.header(DRY_RUN_HEADER, 'true');
    }

    if (
      result !== null &&
      typeof result === 'object' &&
      !Array.isArray(result)
    ) {
      return {
        ...(result as Record<string, unknown>),
        dry_run: true,
        would_change: wouldChange,
      };
    }

    return {
      data: result,
      dry_run: true,
      would_change: wouldChange,
    };
  }
}
