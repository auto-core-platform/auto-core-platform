import type { Prisma } from '@prisma/client';
import { marketingGrantProofComplete } from './customer-consent-event-validation.js';
import { MARKETING_CONSENT_PURPOSES } from './customer-consent.purposes.js';

export const PROOF_SELECT = {
  id: true,
  controller_legal_entity_id: true,
  purpose: true,
  channel: true,
  status: true,
  sequence: true,
  basis: true,
  text_version: true,
  text_snapshot: true,
  recorded_at: true,
} satisfies Prisma.CustomerConsentSelect;

type ProofRow = Prisma.CustomerConsentGetPayload<{
  select: typeof PROOF_SELECT;
}>;

const ledgerKey = (row: ProofRow) =>
  `${row.controller_legal_entity_id}|${row.purpose}|${row.channel}`;

/**
 * The marketing consents that can lift a block: proven GRANTED entries that are still the newest of their
 * controller, purpose and channel, recorded after `since` (when the block was set). Newest first.
 */
export function provenConsentsSince(rows: ProofRow[], since: Date): ProofRow[] {
  const newest = new Map<string, ProofRow>();
  for (const row of rows) {
    const known = newest.get(ledgerKey(row));
    if (!known || row.sequence > known.sequence) {
      newest.set(ledgerKey(row), row);
    }
  }
  return [...newest.values()]
    .filter(
      (row) =>
        MARKETING_CONSENT_PURPOSES.includes(row.purpose) &&
        row.status === 'GRANTED' &&
        row.recorded_at > since &&
        marketingGrantProofComplete(row),
    )
    .sort((a, b) => b.recorded_at.getTime() - a.recorded_at.getTime());
}
