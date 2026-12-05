import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, catchError, from, map, mergeMap, throwError } from 'rxjs';
import type { ScannerRequest } from './scanner-auth.guard.js';
import { ScannerRequestLogService } from './scanner-request-log.service.js';

/**
 * Writes the request-log row of a request that passed the guard (ADR-0044 section 2). A refused request never
 * reaches an interceptor; the guard logs those itself. Records status and context only, never a body.
 */
@Injectable()
export class ScannerRequestLogInterceptor implements NestInterceptor {
  constructor(private readonly requestLog: ScannerRequestLogService) {}

  intercept<T>(context: ExecutionContext, next: CallHandler<T>): Observable<T> {
    const http = context.switchToHttp();
    const principal = http.getRequest<ScannerRequest>().scannerPrincipal;
    if (!principal) {
      return next.handle();
    }
    const response = http.getResponse<Response>();

    return next.handle().pipe(
      mergeMap((value: T) =>
        from(this.requestLog.record(principal, response.statusCode)).pipe(
          map(() => value),
        ),
      ),
      catchError((error: unknown) => {
        const status = error instanceof HttpException ? error.getStatus() : 500;
        return from(this.requestLog.record(principal, status)).pipe(
          mergeMap(() => throwError(() => error)),
        );
      }),
    );
  }
}
