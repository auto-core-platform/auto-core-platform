import {
  SCANNER_OPERATION_TABLE,
  type ScannerOperation,
} from './operation-table.scanner.js';
import {
  isOperationAllowed,
  type EffectiveAccess,
} from './permission-resolver.js';

/** Every scanner call arrives as one POST to the SOAP endpoint (ADR-0044 section 1). */
const SCANNER_REQUEST = {
  method: 'POST',
  path: '/api/integrations/autoscan/soap',
};

/**
 * Whether the linked user may perform a scanner operation: the permissions of the web operation it stands for,
 * checked as for a web request (ADR-0044 section 2), including the DEMO request mask.
 */
export function isScannerOperationAllowed(
  operation: ScannerOperation,
  access: EffectiveAccess,
): boolean {
  return isOperationAllowed(
    SCANNER_OPERATION_TABLE[operation].operation,
    access,
    SCANNER_REQUEST,
  );
}
