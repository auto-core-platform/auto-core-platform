import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';

/** Maps multer's LIMIT_FILE_SIZE (a bare 413) to the client-safe document code. */
@Injectable()
export class PurchaseInvoiceDocumentUploadInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (
          error instanceof HttpException &&
          error.getStatus() === Number(HttpStatus.PAYLOAD_TOO_LARGE)
        ) {
          return throwError(
            () =>
              new PayloadTooLargeException({
                code: 'PURCHASE_DOCUMENT_TOO_LARGE',
                message: 'Document is larger than 10 MB',
              }),
          );
        }
        return throwError(() => error);
      }),
    );
  }
}
