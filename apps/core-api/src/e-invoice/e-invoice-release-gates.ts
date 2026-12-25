import type { EInvoiceReleaseGate } from '@prisma/client';
import { einvoiceProfiles } from '../finance/einvoice/einvoice-profile.registry.js';

export const E_INVOICE_RELEASE_GATES = [
  'G1_RENDERING',
  'G1_PACKAGING',
  'G1_VALIDATION',
  'G2_BUNDLE',
  'G3_ACCEPTANCE',
] as const satisfies readonly EInvoiceReleaseGate[];

/** The release the platform operator qualified; unset means that no evidence can be current. */
export function currentEInvoiceReleaseId(): string | null {
  return process.env.E_INVOICE_RELEASE_ID?.trim() || null;
}

/**
 * The gates without proof for this exact release (ADR-0055). G2 must also cover the rule bundle of
 * every activated profile, so a changed bundle makes the old proof stale.
 */
export function missingReleaseGates(
  evidence: {
    gate: EInvoiceReleaseGate;
    release_id: string;
    bundle_sha256: string;
  }[],
  releaseId: string | null,
  profileCodes: readonly string[],
): EInvoiceReleaseGate[] {
  const current = evidence.filter((row) => row.release_id === releaseId);
  const bundles = einvoiceProfiles
    .filter((profile) => profileCodes.includes(profile.profileCode))
    .map((profile) => profile.bundleSha256);
  return E_INVOICE_RELEASE_GATES.filter((gate) => {
    const rows = current.filter((row) => row.gate === gate);
    if (gate !== 'G2_BUNDLE') return rows.length === 0;
    return (
      rows.length === 0 ||
      bundles.some((sha) => !rows.some((row) => row.bundle_sha256 === sha))
    );
  });
}
