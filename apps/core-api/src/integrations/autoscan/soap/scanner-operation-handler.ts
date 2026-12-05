import type { ScannerOperation } from '../../../permissions/operation-table.scanner.js';
import type { ScannerOperationContext } from '../scanner-request-resolver.service.js';
import type { ScannerPrincipal } from '../scanner-principal.js';
import type {
  ScannerSiteRunner,
  ScannerSiteTarget,
} from '../scanner-site-runner.service.js';
import type { ResultFields } from './soap-response.js';
import { readString } from './soap-xml.js';

export type ScannerOperationCall = {
  principal: ScannerPrincipal;
  context: ScannerOperationContext;
  /** The parsed `request` element: strings and nested objects only. */
  request: Record<string, unknown>;
};

/**
 * One scanner operation: maps the contract request, calls domain services and serializes the operation's own
 * result fields (in contract order). The adapter has already authenticated, authorized and will map errors, so
 * a handler holds no business logic and throws domain errors as they are.
 */
export type ScannerOperationHandler = {
  operation: ScannerOperation;
  handle(call: ScannerOperationCall): Promise<ResultFields>;
};

/** Operation tickets (AS-1d, AS-3c, AS-4b, ...) register their handlers under this token. */
export const SCANNER_OPERATION_HANDLERS = Symbol('SCANNER_OPERATION_HANDLERS');

/**
 * Runs a call in the storage site its `StorageLocation` maps to (ADR-0044 section 3): the shared start of every
 * operation that reads or writes stock.
 */
export const inStorageSite =
  (runner: ScannerSiteRunner) =>
  (
    { principal, context, request }: ScannerOperationCall,
    fn: (target: ScannerSiteTarget) => Promise<ResultFields>,
  ) =>
    runner.runInStorageSite(
      principal,
      context,
      readString(request, 'StorageLocation'),
      fn,
    );
