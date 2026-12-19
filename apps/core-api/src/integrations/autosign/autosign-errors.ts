import {
  SignatureProviderError,
  type SignatureProviderErrorType,
} from '../../signature/signature-provider.port.js';

/** Operations whose HTTP 404 (without an autosign code) means something specific. */
export type AutosignOperation =
  | 'createRequest'
  | 'pushToClient'
  | 'listClients'
  | 'fetchStatus'
  | 'listPending'
  | 'download'
  | 'acknowledge';

const CODE_TYPES: Record<number, SignatureProviderErrorType> = {
  1000: 'PROVIDER_REJECTED',
  1001: 'PROVIDER_REJECTED',
  1002: 'PROVIDER_REJECTED',
  1003: 'PROVIDER_REJECTED',
  1004: 'PROVIDER_REJECTED',
  1005: 'DOCUMENT_TOO_LARGE',
  1006: 'PROVIDER_REJECTED',
  2000: 'CLIENT_UNKNOWN',
  3000: 'ALREADY_SIGNED',
  3001: 'PROVIDER_REJECTED',
  3002: 'PROVIDER_REJECTED',
  3003: 'PROVIDER_REJECTED',
  3004: 'INVALID_ACKNOWLEDGEMENT_STATE',
  3005: 'EXTERNAL_LINKS_DISABLED',
  3006: 'PROVIDER_EMAIL_FAILED',
  3007: 'PROVIDER_EMAIL_FAILED',
  3008: 'PROVIDER_EMAIL_FAILED',
  3009: 'CONCURRENT_MODIFICATION',
};

/** `ErrorDetails.code` when the body carries one; only the number is read, never `message`. */
function readErrorCode(body: Buffer): number | null {
  if (body.length === 0) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(body.toString('utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'code' in parsed) {
      const { code } = parsed;
      return typeof code === 'number' && Number.isInteger(code) ? code : null;
    }
  } catch {
    // Not JSON: handled like a missing body (O20).
  }
  return null;
}

/**
 * Maps a non-2xx answer to an ACP error type. The autosign `ErrorDetails.code` decides, whatever the HTTP status
 * (ADR-0049 §4); without an application code the HTTP status decides.
 */
export function mapAutosignError(
  operation: AutosignOperation,
  status: number,
  body: Buffer,
): SignatureProviderError {
  const code = readErrorCode(body);
  if (code !== null && code >= 1000) {
    return new SignatureProviderError(
      CODE_TYPES[code] ?? 'PROVIDER_REJECTED',
      String(code),
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new SignatureProviderError('UNAUTHORIZED', `HTTP_${status}`, status);
  }
  if (status >= 500) {
    return new SignatureProviderError(
      'PROVIDER_UNAVAILABLE',
      `HTTP_${status}`,
      status,
    );
  }
  if (status === 404) {
    if (operation === 'pushToClient') {
      return new SignatureProviderError('CLIENT_UNKNOWN', 'HTTP_404', status);
    }
    if (
      operation === 'fetchStatus' ||
      operation === 'download' ||
      operation === 'acknowledge'
    ) {
      return new SignatureProviderError('NOT_FOUND', 'HTTP_404', status);
    }
  }
  return new SignatureProviderError(
    'PROVIDER_REJECTED',
    `HTTP_${status}`,
    status,
  );
}
