import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { SCANNER_OPERATION_TABLE } from '../../../permissions/operation-table.scanner.js';
import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';
import { ScannerError } from '../scanner-errors.js';
import type { ScannerPrincipal } from '../scanner-principal.js';
import { ScannerRequestResolver } from '../scanner-request-resolver.service.js';
import { ScannerLocaleService } from './scanner-locale.service.js';
import {
  ADAPTER_FAILURES,
  mapScannerFailure,
  type ScannerFailure,
} from './scanner-failure.js';
import {
  SCANNER_OPERATION_HANDLERS,
  type ScannerOperationHandler,
} from './scanner-operation-handler.js';
import {
  serializeHealth,
  serializeResult,
  type HealthState,
} from './soap-response.js';
import {
  operationFromSoapAction,
  readString,
  type SoapCall,
} from './soap-xml.js';

const SYSTEM_NAME = 'Auto Core Platform';
const SYSTEM_VERSION = readSystemVersion();

/** The API's own `package.json`, one level above `src` and `dist`. `npm_package_version` is unset in the image. */
function readSystemVersion(): string {
  try {
    const file = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../package.json',
    );
    const { version } = JSON.parse(readFileSync(file, 'utf8')) as {
      version?: unknown;
    };
    return typeof version === 'string' ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}
const CONTRACT_VERSION = '1';

function isScannerOperation(
  operation: string,
): operation is keyof typeof SCANNER_OPERATION_TABLE {
  return Object.hasOwn(SCANNER_OPERATION_TABLE, operation);
}

/**
 * Dispatches one authenticated SOAP call (ADR-0044 section 1): `GetHealth`, an implemented operation or the
 * type-3 answer for an operation whose handler does not exist yet. Business errors become HTTP 200 envelopes;
 * anything else is thrown for the fault filter.
 */
@Injectable()
export class AutoscanSoapService {
  private readonly handlers: ReadonlyMap<string, ScannerOperationHandler>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: ScannerRequestResolver,
    private readonly locales: ScannerLocaleService,
    @Inject(SCANNER_OPERATION_HANDLERS)
    handlers: readonly ScannerOperationHandler[],
  ) {
    this.handlers = new Map(handlers.map((h) => [h.operation, h]));
  }

  /** Returns the response envelope. */
  async process(
    principal: ScannerPrincipal,
    call: SoapCall,
    soapAction: string | undefined,
  ): Promise<string> {
    principal.log.operation = call.operation;
    const actionOperation = operationFromSoapAction(soapAction);
    const mismatch =
      actionOperation !== undefined && actionOperation !== call.operation;

    if (call.operation === 'GetHealth') {
      if (mismatch) {
        // A malformed request, not a health state: GetHealth never answers with a business error.
        throw new BadRequestException();
      }
      return this.health(principal);
    }

    const userId = readString(call.request, 'UserId');
    try {
      if (mismatch) {
        return await this.failure(
          principal,
          call,
          userId,
          ADAPTER_FAILURES.SOAP_ACTION_MISMATCH,
        );
      }
      if (!isScannerOperation(call.operation)) {
        return await this.failure(
          principal,
          call,
          userId,
          ADAPTER_FAILURES.UNSUPPORTED_OPERATION,
        );
      }
      return await this.run(principal, call, call.operation, userId);
    } catch (error) {
      const module = isScannerOperation(call.operation)
        ? SCANNER_OPERATION_TABLE[call.operation].module
        : undefined;
      const mapped = mapScannerFailure(error, module);
      if (!mapped) {
        throw error;
      }
      return this.failure(principal, call, userId, mapped);
    }
  }

  private async run(
    principal: ScannerPrincipal,
    call: SoapCall,
    operation: keyof typeof SCANNER_OPERATION_TABLE,
    userId: string | undefined,
  ): Promise<string> {
    const handler = this.handlers.get(operation);
    if (!handler) {
      // Operations without a handler yet answer like a module that is not enabled (type 3).
      principal.log.reason = 'SCANNER_MODULE_DISABLED';
      throw new ScannerError('SCANNER_MODULE_DISABLED');
    }
    const context = await this.resolver.authorize(principal, {
      operation,
      installationId: readString(call.request, 'InstallationId'),
      userId,
    });
    const fields = await handler.handle({
      principal,
      context,
      request: call.request,
    });
    return serializeResult(
      call.operation,
      { statusCode: '0', message: 'OK', displayMessage: '' },
      fields,
    );
  }

  private async failure(
    principal: ScannerPrincipal,
    call: SoapCall,
    userId: string | undefined,
    failure: ScannerFailure,
  ): Promise<string> {
    principal.log.reason ??= failure.statusCode;
    const language = await this.locales.resolve(principal, userId);
    return serializeResult(call.operation, {
      statusCode: failure.statusCode,
      message: failure.message,
      displayMessage: createIntegrationsTranslator(language)(
        failure.displayKey,
      ),
    });
  }

  /** `GetHealth` when authentication could not reach the database. */
  unhealthy(): string {
    return this.healthEnvelope('Unhealthy', 'Database unavailable.');
  }

  private async health(principal: ScannerPrincipal): Promise<string> {
    const status = await this.healthState(principal);
    return this.healthEnvelope(status.state, status.description);
  }

  private healthEnvelope(state: HealthState, description: string): string {
    return serializeHealth({
      status: state,
      version: CONTRACT_VERSION,
      description,
      systemName: SYSTEM_NAME,
      systemVersion: SYSTEM_VERSION,
    });
  }

  private async healthState(
    principal: ScannerPrincipal,
  ): Promise<{ state: HealthState; description: string }> {
    try {
      await this.prisma.scannerIntegration.findFirst({
        where: { id: principal.integrationId },
        select: { id: true },
      });
    } catch {
      return { state: 'Unhealthy', description: 'Database unavailable.' };
    }
    if (principal.enabledModules.length === 0) {
      return { state: 'Degraded', description: 'Integration is disabled.' };
    }
    return { state: 'Healthy', description: 'OK' };
  }
}
