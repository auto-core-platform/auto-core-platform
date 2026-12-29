import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { vehicleDocumentTooLarge } from './vehicle-document-file.js';

/** Maps multer's LIMIT_FILE_SIZE (a bare 413) to the client-safe document code. */
@Injectable()
export class VehicleDocumentUploadInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof HttpException &&
            error.getStatus() === Number(HttpStatus.PAYLOAD_TOO_LARGE)
              ? vehicleDocumentTooLarge()
              : error,
          ),
        ),
      );
  }
}
