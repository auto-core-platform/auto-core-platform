import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { mergeMap, type Observable } from 'rxjs';
import { VehicleCostVisibility } from './vehicle-cost-visibility.js';

/**
 * AUT-3578: vehicle rows are embedded in many responses (vehicles, orders, invoices, purchases), so the Einstand is
 * removed for every endpoint here instead of in each controller.
 */
@Injectable()
export class VehicleCostResponseInterceptor implements NestInterceptor {
  constructor(private readonly costVisibility: VehicleCostVisibility) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(mergeMap((body: unknown) => this.costVisibility.redact(body)));
  }
}
