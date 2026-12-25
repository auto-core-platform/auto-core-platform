import { Injectable, Logger } from '@nestjs/common';
import { resolveSecretKek } from '../common/crypto/secret-envelope.js';
import type { EInvoiceProfile } from '../finance/einvoice/einvoice-profile.registry.js';
import {
  type EInvoiceValidationEvidence,
  validateEInvoiceCandidate,
} from '../finance/einvoice/einvoice-validator.client.js';
import {
  eInvoiceValidationFailed,
  eInvoiceValidatorUnavailable,
} from './e-invoice-errors.js';

/** Versioned allowlist of rule warnings that do not stop issuing. Empty: every warning stops it. */
const ALLOWED_WARNINGS: ReadonlySet<string> = new Set();

/** The private KoSIT service. Called only outside database transactions. */
@Injectable()
export class EInvoiceValidator {
  private readonly logger = new Logger(EInvoiceValidator.name);

  async validate(
    profile: EInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence> {
    const serviceUrl = process.env.E_INVOICE_VALIDATOR_URL?.trim();
    // Without a staging key the validated bytes could not be kept, so stop before numbering.
    if (!serviceUrl || !resolveSecretKek()) {
      throw eInvoiceValidatorUnavailable();
    }
    let evidence: EInvoiceValidationEvidence;
    try {
      evidence = await this.request(serviceUrl, profile, xml);
    } catch (error) {
      this.logger.warn(
        `E-invoice validator failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw eInvoiceValidatorUnavailable();
    }
    const failed = evidence.findings.filter(
      (finding) => !ALLOWED_WARNINGS.has(finding.ruleId),
    );
    if (evidence.decision !== 'ACCEPT' || failed.length > 0) {
      throw eInvoiceValidationFailed(failed.map((finding) => finding.ruleId));
    }
    return evidence;
  }

  protected request(
    serviceUrl: string,
    profile: EInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence> {
    return validateEInvoiceCandidate({ serviceUrl }, profile, xml);
  }
}
