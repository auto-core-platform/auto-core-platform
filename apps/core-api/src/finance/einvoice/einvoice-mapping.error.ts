export type EInvoiceMappingReason =
  | 'UNKNOWN_UNIT'
  | 'AW_FACTOR_MISSING'
  | 'UNIT_PRECISION'
  | 'MARGIN_SCHEME'
  | 'UNSUPPORTED_TAX_CASE'
  | 'UNSUPPORTED_PAYMENT'
  | 'AMOUNT_MISMATCH'
  | 'MIXED_ORIGINALS'
  | 'MISSING_FACTS'
  | 'INVALID_TEXT';

/** Why frozen facts cannot become an e-invoice. The message names fields and lines, never XML. */
export class EInvoiceMappingError extends Error {
  constructor(
    readonly reason: EInvoiceMappingReason,
    message: string,
    /** Names of the missing facts, when that is the reason. */
    readonly missingFields?: readonly string[],
  ) {
    super(message);
    this.name = 'EInvoiceMappingError';
  }
}
