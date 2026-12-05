import { Injectable } from '@nestjs/common';
import { TYRE_RECEIPT_LEGAL_VERSION } from './tyre-receipt.constants.js';

/**
 * Legal text bundle the receipt may render. Defaults to v1.0 (QA default
 * behind the flag); `TYRE_STORAGE_RECEIPT_LEGAL_VERSION` set to anything else
 * (including empty) means the bundle is not configured.
 */
@Injectable()
export class TyreReceiptLegalConfig {
  configuredVersion(): string | null {
    const raw = process.env.TYRE_STORAGE_RECEIPT_LEGAL_VERSION;
    const value = raw === undefined ? TYRE_RECEIPT_LEGAL_VERSION : raw.trim();
    return value === TYRE_RECEIPT_LEGAL_VERSION ? value : null;
  }
}
