import { Injectable, Logger } from '@nestjs/common';
import type { InboundEInvoiceProfile } from '../../finance/einvoice/einvoice-profile.registry.js';
import {
  type EInvoiceValidationEvidence,
  EInvoiceValidatorError,
  validateEInvoiceCandidate,
} from '../../finance/einvoice/einvoice-validator.client.js';

/** The private KoSIT service for received files. Called only outside database transactions. */
@Injectable()
export class SupplierEInvoiceValidator {
  private readonly logger = new Logger(SupplierEInvoiceValidator.name);

  /** Null when there is no answer that can be trusted: not configured, timeout or other evidence. */
  async validate(
    profile: InboundEInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence | null> {
    const serviceUrl = process.env.E_INVOICE_VALIDATOR_URL?.trim();
    if (!serviceUrl) return null;
    try {
      return await this.request(serviceUrl, profile, xml);
    } catch (error) {
      if (!(error instanceof EInvoiceValidatorError)) throw error;
      this.logger.warn(`Supplier e-invoice validator failed: ${error.reason}`);
      return null;
    }
  }

  protected request(
    serviceUrl: string,
    profile: InboundEInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence> {
    return validateEInvoiceCandidate({ serviceUrl }, profile, xml);
  }
}
