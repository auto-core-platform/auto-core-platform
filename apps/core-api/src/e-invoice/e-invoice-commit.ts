import type { Prisma } from '@prisma/client';
import { resolveSecretKek } from '../common/crypto/secret-envelope.js';
import type { EInvoiceValidationEvidence } from '../finance/einvoice/einvoice-validator.client.js';
import type { EInvoiceCorrection } from '../finance/einvoice/einvoice-credit-note.js';
import type { EInvoiceSnapshot } from '../finance/einvoice/einvoice-standard-invoice.js';
import { E_INVOICE_UNIT_MAPPING_VERSION } from '../finance/einvoice/einvoice-units.js';
import { hashInvoiceSnapshot } from '../invoices/invoice-snapshot-hash.js';
import {
  buildEInvoiceCandidate,
  E_INVOICE_SERIALIZER_VERSION,
  type EInvoiceCandidate,
  type EInvoiceCandidateInput,
} from './e-invoice-candidate.js';
import {
  eInvoiceValidatorUnavailable,
  EInvoicePreviewStale,
} from './e-invoice-errors.js';
import {
  type EInvoiceFactSource,
  loadCorrectionFacts,
  loadEInvoiceFacts,
} from './e-invoice-facts.js';
import {
  assertEInvoiceIssuanceAllowed,
  type EInvoiceIssuanceInput,
} from './e-invoice-issuance.gate.js';
import { sealEInvoiceStage } from './e-invoice-stage.js';

/** What the lock-free preflight proved about one candidate. Built on the server only. */
export type EInvoicePreflight = {
  candidate: EInvoiceCandidate;
  evidence: EInvoiceValidationEvidence;
  checkedAt: Date;
};

export type EInvoiceCommitInput<S extends EInvoiceSnapshot> = {
  gate: EInvoiceIssuanceInput;
  sourceId: string;
  /** The draft's `updatedAt` before this transaction touched it. */
  draftUpdatedAt: Date;
  /** The invoice itself, or the original of a credit note. */
  invoice: EInvoiceFactSource;
  /** Set for a credit note: the original that it corrects. */
  correction?: EInvoiceCorrection;
  prepared: {
    snapshot: S;
    ownership: { siteId: string };
  };
  preflight: EInvoicePreflight | null;
};

/** What a commit path does with its number; an ordinary issue keeps the snapshot and stages nothing. */
export type EInvoiceStaging<S extends EInvoiceSnapshot> = {
  /** Call with the allocated number; returns the snapshot to persist. */
  seal(number: string): S;
  /**
   * Document, XML staging, evidence and outbox row, in the number's transaction. The ID is that of
   * the invoice, or of the credit note.
   */
  persist(
    tx: Prisma.TransactionClient,
    sourceDocumentId: string,
  ): Promise<void>;
};

/** The exact validated bytes, encrypted; only the publication job reads them. */
function stagedXml(tenantId: string, documentId: string, xml: Buffer) {
  const kek = resolveSecretKek();
  if (!kek) throw eInvoiceValidatorUnavailable();
  return sealEInvoiceStage({
    tenantId,
    documentId,
    kind: 'XML',
    bytes: xml,
    kek,
  });
}

async function persistStaging(
  tx: Prisma.TransactionClient,
  input: EInvoiceCandidateInput,
  preflight: EInvoicePreflight,
  snapshot: EInvoiceSnapshot,
  sourceDocumentId: string,
): Promise<void> {
  const { candidate, evidence } = preflight;
  const { tenantId, profile } = input;
  const document = await tx.eInvoiceDocument.create({
    data: {
      tenant_id: tenantId,
      site_id: input.siteId,
      legal_entity_id: input.legalEntityId,
      ...(input.correction
        ? { credit_note_id: sourceDocumentId }
        : { invoice_id: sourceDocumentId }),
      profile_code: profile.profileCode,
      profile_version: profile.profileVersion,
      snapshot_sha256: hashInvoiceSnapshot(snapshot),
      xml_sha256: candidate.xmlSha256,
    },
  });
  const owned = { tenant_id: tenantId, document_id: document.id };
  await tx.eInvoiceStage.create({
    data: {
      ...owned,
      kind: 'XML',
      encrypted_bytes: stagedXml(tenantId, document.id, candidate.xml),
      sha256: candidate.xmlSha256,
    },
  });
  await tx.eInvoiceValidation.create({
    data: {
      ...owned,
      kind: 'XML',
      content_sha256: evidence.xmlSha256,
      tool_version: evidence.validatorVersion,
      bundle_version: evidence.bundleVersion,
      bundle_sha256: evidence.bundleSha256,
      outcome: evidence.decision,
      rule_ids: evidence.findings.map((finding) => finding.ruleId),
      report_sha256: evidence.reportSha256,
      checked_at: preflight.checkedAt,
    },
  });
  await tx.eInvoiceDispatch.create({
    data: { ...owned, operation: 'PUBLISH', request_key: document.id },
  });
}

/**
 * The gate inside the commit transaction (ADR-0054 §4), before a number is allocated: only local,
 * deterministic checks on locked facts. Throws `EInvoicePreviewStale` when the preflight does not
 * describe the locked document.
 */
export async function openEInvoiceCommit<S extends EInvoiceSnapshot>(
  tx: Prisma.TransactionClient,
  input: EInvoiceCommitInput<S>,
): Promise<EInvoiceStaging<S>> {
  const { preflight, prepared, gate, correction } = input;
  const structured = await assertEInvoiceIssuanceAllowed(tx, {
    ...gate,
    // A credit note has no trade-in; only the invoice snapshot carries the offset.
    hasTradeIn:
      'in_kind_offset' in prepared.snapshot &&
      Boolean(prepared.snapshot.in_kind_offset),
  });
  if (!structured && !preflight) {
    return { seal: () => prepared.snapshot, persist: () => Promise.resolve() };
  }
  if (!structured || !preflight) throw new EInvoicePreviewStale();

  const candidateInput: EInvoiceCandidateInput = {
    tenantId: gate.tenantId,
    siteId: prepared.ownership.siteId,
    legalEntityId: gate.legalEntityId,
    sourceId: input.sourceId,
    draftVersion: input.draftUpdatedAt.toISOString(),
    profile: structured.profile,
    snapshot: prepared.snapshot,
    facts: correction
      ? await loadCorrectionFacts(
          tx,
          gate.tenantId,
          gate.legalEntityId,
          input.invoice,
          correction.original,
        )
      : await loadEInvoiceFacts(
          tx,
          gate.tenantId,
          gate.legalEntityId,
          input.invoice,
        ),
    correction,
  };
  const locked = buildEInvoiceCandidate(
    candidateInput,
    preflight.candidate.number,
  );
  if (locked.bindingSha256 !== preflight.candidate.bindingSha256) {
    throw new EInvoicePreviewStale();
  }

  let sealed: S | undefined;
  return {
    seal(number) {
      const final = buildEInvoiceCandidate(candidateInput, number);
      if (
        number !== preflight.candidate.number ||
        !final.xml.equals(preflight.candidate.xml)
      ) {
        throw new EInvoicePreviewStale();
      }
      sealed = {
        ...prepared.snapshot,
        e_invoice: {
          profile_code: structured.profile.profileCode,
          profile_version: structured.profile.profileVersion,
          bundle_sha256: structured.profile.bundleSha256,
          serializer_version: E_INVOICE_SERIALIZER_VERSION,
          mapping_version: E_INVOICE_UNIT_MAPPING_VERSION,
          facts: candidateInput.facts,
        },
      };
      return sealed;
    },
    async persist(writeTx, sourceDocumentId) {
      if (!sealed)
        throw new Error('An e-invoice is sealed before it is staged.');
      await persistStaging(
        writeTx,
        candidateInput,
        preflight,
        sealed,
        sourceDocumentId,
      );
    },
  };
}
