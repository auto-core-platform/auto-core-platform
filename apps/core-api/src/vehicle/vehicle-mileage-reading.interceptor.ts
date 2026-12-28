import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { from, mergeMap, type Observable } from 'rxjs';
import { VehicleMileageService } from './vehicle-mileage.service.js';

/** Adds the current mileage with date and origin to the vehicle detail (file and quick view). */
@Injectable()
export class VehicleMileageReadingInterceptor implements NestInterceptor {
  constructor(private readonly mileage: VehicleMileageService) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<object>,
  ): Observable<object> {
    const request = context.switchToHttp().getRequest<Request>();
    const vehicleId = String(request.params.id);
    return next.handle().pipe(
      mergeMap((vehicle) =>
        from(
          this.mileage.read(vehicleId).then(({ current }) => ({
            ...vehicle,
            mileage_reading: current,
          })),
        ),
      ),
    );
  }
}
