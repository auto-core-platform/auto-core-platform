import { Injectable } from '@nestjs/common';
import { TYRE_RECEIPT_LEGAL_VERSION } from './tyre-receipt.constants.js';

/**
 * Legal text bundle the receipt may render. Fails closed: only an explicit
 * `TYRE_STORAGE_RECEIPT_LEGAL_VERSION=tyre-storage-receipt-v1.0` enables it.
 * Unset, empty or any other value means the bundle is not configured, so the
 * tenant flag alone can never publish unreviewed texts.
 */
@Injectable()
export class TyreReceiptLegalConfig {
  configuredVersion(): string | null {
    const value = process.env.TYRE_STORAGE_RECEIPT_LEGAL_VERSION?.trim();
    return value === TYRE_RECEIPT_LEGAL_VERSION ? value : null;
  }
}
