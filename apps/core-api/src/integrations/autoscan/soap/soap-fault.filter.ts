import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { serializeFault } from './soap-response.js';

/**
 * Exception filter of the SOAP route. An HttpException (401 without detail, 429, 400) keeps its status and sends
 * no body. Anything else is a SOAP fault with a trace id; the cause stays in the server log, keyed by that id.
 */
@Catch()
export class SoapFaultFilter implements ExceptionFilter {
  private readonly logger = new Logger(SoapFaultFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      response.status(exception.getStatus()).end();
      return;
    }
    const traceId = randomUUID();
    this.logger.error(
      `SOAP fault ${traceId}`,
      exception instanceof Error ? exception.stack : String(exception),
    );
    response
      .status(500)
      .type('text/xml; charset=utf-8')
      .send(serializeFault(traceId));
  }
}
