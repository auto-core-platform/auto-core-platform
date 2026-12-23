import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { from, map, mergeMap, type Observable } from 'rxjs';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { maskVendorBankDetails } from './vendor-bank-mask.js';

export const VENDOR_BANK_PERMISSION = 'vendor.bank.manage';

/**
 * Masks vendor bank details in every response of a controller unless the member may manage them (AUT-3702).
 * Fails closed: without a resolvable member the values are masked. Put it on each controller that returns vendors.
 */
@Injectable()
export class VendorBankMaskInterceptor implements NestInterceptor {
  constructor(private readonly resolver: PermissionResolver) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { user } = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    return next
      .handle()
      .pipe(
        mergeMap((body: unknown) =>
          from(this.resolver.resolveUser(user)).pipe(
            map((access) =>
              access?.permissions.has(VENDOR_BANK_PERMISSION)
                ? body
                : maskVendorBankDetails(body),
            ),
          ),
        ),
      );
  }
}
