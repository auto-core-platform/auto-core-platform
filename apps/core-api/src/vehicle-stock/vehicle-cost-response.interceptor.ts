import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { mergeMap, type Observable } from 'rxjs';
import { VehicleCostVisibility } from './vehicle-cost-visibility.js';

const VEHICLE_COST_REPORT = 'vehicleCostReport';

/** AUT-3609: a report route whose Einstand `vehicle_stock.report.margin` may read too. */
export const VehicleCostReport = () => SetMetadata(VEHICLE_COST_REPORT, true);

/**
 * AUT-3578: vehicle rows are embedded in many responses (vehicles, orders, invoices, purchases), so the Einstand is
 * removed for every endpoint here instead of in each controller.
 */
@Injectable()
export class VehicleCostResponseInterceptor implements NestInterceptor {
  constructor(private readonly costVisibility: VehicleCostVisibility) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isReport =
      Reflect.getMetadata(VEHICLE_COST_REPORT, context.getHandler()) === true;
    return next
      .handle()
      .pipe(mergeMap((body: unknown) => this.redact(body, isReport)));
  }

  private async redact(body: unknown, isReport: boolean): Promise<unknown> {
    if (isReport && (await this.costVisibility.canReadReportCost())) {
      return body;
    }
    return this.costVisibility.redact(body);
  }
}
