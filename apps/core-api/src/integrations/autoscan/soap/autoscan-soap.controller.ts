import {
  Controller,
  Header,
  HttpCode,
  Post,
  Req,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Public } from '../../../common/decorators/public.decorator.js';
import { ScannerAuthGuard } from '../scanner-auth.guard.js';
import { ScannerRequestLogInterceptor } from '../scanner-request-log.interceptor.js';
import { AutoscanSoapService } from './autoscan-soap.service.js';
import type { SoapRequest } from './soap-body.middleware.js';
import { SoapFaultFilter } from './soap-fault.filter.js';

/**
 * `POST /api/integrations/autoscan/soap`: the one binding of autoscan's `DmsEndpointService` (ADR-0044
 * section 1). No WSDL is served. `@Public()` only skips the session guard; `ScannerAuthGuard` authenticates.
 */
@Public()
@UseGuards(ScannerAuthGuard)
@UseInterceptors(ScannerRequestLogInterceptor)
@UseFilters(SoapFaultFilter)
@Controller('integrations/autoscan/soap')
export class AutoscanSoapController {
  constructor(private readonly soap: AutoscanSoapService) {}

  @Post()
  @HttpCode(200)
  @Header('Content-Type', 'text/xml; charset=utf-8')
  handle(@Req() req: SoapRequest): Promise<string> {
    if (req.scannerDbUnavailable) {
      return Promise.resolve(this.soap.unhealthy());
    }
    const action = req.headers.soapaction;
    // `soapCall` and `scannerPrincipal` are set by the body middleware and the guard before this runs.
    return this.soap.process(
      req.scannerPrincipal!,
      req.soapCall!,
      typeof action === 'string' ? action : undefined,
    );
  }
}
