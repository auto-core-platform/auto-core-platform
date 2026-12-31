import { createHash } from 'node:crypto';
import {
  serializeCreditNote,
  serializeStandardInvoice,
} from '../finance/einvoice/einvoice-cii.writer.js';
import type { EInvoiceCorrection } from '../finance/einvoice/einvoice-credit-note.js';
import { EInvoiceMappingError } from '../finance/einvoice/einvoice-mapping.error.js';
import type { EInvoiceProfile } from '../finance/einvoice/einvoice-profile.registry.js';
import type {
  EInvoiceFrozenFacts,
  EInvoiceSnapshot,
} from '../finance/einvoice/einvoice-standard-invoice.js';
import { E_INVOICE_UNIT_MAPPING_VERSION } from '../finance/einvoice/einvoice-units.js';
import { hashCanonicalJson } from '../invoices/invoice-snapshot-hash.js';
import { eInvoiceFactsIncomplete } from './e-invoice-errors.js';

export const E_INVOICE_SERIALIZER_VERSION = 'cii-v1';

export type EInvoiceCandidateInput = {
  tenantId: string;
  siteId: string;
  legalEntityId: string;
  /** Sales order, workshop order or vehicle sale of the invoice, or the credit note. */
  sourceId: string;
  /** Version of the draft the candidate was built from. */
  draftVersion: string;
  profile: EInvoiceProfile;
  snapshot: EInvoiceSnapshot;
  facts: EInvoiceFrozenFacts;
  /** Set for a credit note: the original that it corrects. */
  correction?: EInvoiceCorrection;
};

export type EInvoiceCandidate = {
  number: string;
  profile: EInvoiceProfile;
  xml: Buffer;
  xmlSha256: string;
  /** Everything the validation result is bound to, apart from the number. */
  bindingSha256: string;
};

export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Pure and deterministic: equal frozen inputs and number give equal bytes and binding. */
export function buildEInvoiceCandidate(
  input: EInvoiceCandidateInput,
  number: string,
): EInvoiceCandidate {
  const { profile, snapshot, facts, correction } = input;
  let xml: Buffer;
  try {
    const source = { profile, invoiceNumber: number, snapshot, facts };
    xml = correction
      ? serializeCreditNote({ ...source, correction }).xml
      : serializeStandardInvoice(source).xml;
  } catch (error) {
    if (error instanceof EInvoiceMappingError) {
      const { message, missingFields } = error;
      throw eInvoiceFactsIncomplete(
        message,
        missingFields ? { missingFields } : {},
      );
    }
    throw error;
  }
  return {
    number,
    profile,
    xml,
    xmlSha256: sha256Hex(xml),
    bindingSha256: hashCanonicalJson({
      tenantId: input.tenantId,
      siteId: input.siteId,
      legalEntityId: input.legalEntityId,
      sourceId: input.sourceId,
      draftVersion: input.draftVersion,
      profileCode: profile.profileCode,
      profileVersion: profile.profileVersion,
      bundleSha256: profile.bundleSha256,
      serializerVersion: E_INVOICE_SERIALIZER_VERSION,
      mappingVersion: E_INVOICE_UNIT_MAPPING_VERSION,
      // By position: a vehicle sale's line IDs exist only once the invoice is created.
      facts: {
        ...facts,
        lineUnits: snapshot.items.map(
          (item) => facts.lineUnits[item.id] ?? null,
        ),
        grossUnitPrices: snapshot.items.map(
          (item) => facts.grossUnitPrices[item.id] ?? null,
        ),
        ...(facts.lineDiscountGross
          ? {
              lineDiscountGross: snapshot.items.map(
                (item) => facts.lineDiscountGross?.[item.id] ?? null,
              ),
            }
          : {}),
      },
      number,
      xmlSha256: sha256Hex(xml),
    }),
  };
}
