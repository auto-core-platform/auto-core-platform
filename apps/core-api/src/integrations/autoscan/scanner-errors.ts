/**
 * Type-3 business errors of the scanner integration (ADR-0044 section 1): the integration is disabled for the
 * module, the installation or site is not mapped, or the user is not linked. The SOAP adapter answers them with
 * HTTP 200 and the `A<T><CC><II>` status code; context `09` is auth and config. They carry stable codes and no
 * request data.
 */
export const SCANNER_ERRORS = {
  SCANNER_INSTALLATION_UNKNOWN: 'A30901',
  SCANNER_USER_NOT_LINKED: 'A30902',
  SCANNER_MODULE_DISABLED: 'A30903',
  SCANNER_PERMISSION_DENIED: 'A30904',
  SCANNER_STORAGE_UNKNOWN: 'A30905',
  SCANNER_SITE_NOT_ALLOWED: 'A30906',
  SCANNER_INSTALLATION_BLOCKED: 'A30907',
  SCANNER_USER_BLOCKED: 'A30908',
  /** A scan moves stock inside one site only; another site goes through a transfer order (ADR-0044 section 6). */
  SCANNER_SITE_CHANGE_REFUSED: 'A20103',
} as const;

export type ScannerErrorCode = keyof typeof SCANNER_ERRORS;

export class ScannerError extends Error {
  readonly soapStatusCode: string;

  constructor(readonly code: ScannerErrorCode) {
    super(code);
    this.name = 'ScannerError';
    this.soapStatusCode = SCANNER_ERRORS[code];
  }
}

/**
 * A business refusal with its own `A<T><CC><II>` code and `DisplayMessage` key (ADR-0044 section 1), for the
 * cases where the scanner user needs more than the generic text of the failure type. The code is stable; the
 * technical message is English and carries no request data.
 */
export class ScannerBusinessError extends Error {
  constructor(
    readonly soapStatusCode: string,
    readonly technicalMessage: string,
  ) {
    super(soapStatusCode);
    this.name = 'ScannerBusinessError';
  }
}
