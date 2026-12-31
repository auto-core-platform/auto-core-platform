/**
 * core-api side of the private KoSIT validator (AUT-4290). Call it only outside database
 * transactions (lock-free preflight). One attempt, one total deadline, no retry.
 */
import { createHash } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { z } from 'zod';
import type {
  EInvoiceProfile,
  InboundEInvoiceProfile,
} from './einvoice-profile.registry.js';

export const EINVOICE_VALIDATOR_DEADLINE_MS = 3_000;

/** The validator checks written and received documents with the same contract. */
export type EInvoiceValidationProfile =
  EInvoiceProfile | InboundEInvoiceProfile;

const evidenceSchema = z.object({
  decision: z.enum(['ACCEPT', 'REJECT']),
  xmlSha256: z.string(),
  profileCode: z.string(),
  profileVersion: z.string(),
  validatorVersion: z.string(),
  bundleVersion: z.string(),
  bundleSha256: z.string(),
  reportSha256: z.string().regex(/^[0-9a-f]{64}$/),
  findings: z.array(z.object({ ruleId: z.string(), severity: z.string() })),
});

export type EInvoiceValidationEvidence = z.infer<typeof evidenceSchema>;

export class EInvoiceValidatorError extends Error {
  constructor(
    readonly reason: 'VALIDATOR_UNAVAILABLE' | 'EVIDENCE_MISMATCH',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'EInvoiceValidatorError';
  }
}

export type EInvoiceValidatorOptions = {
  /** Cloud Run service URL; also the OIDC token audience. */
  serviceUrl: string;
  fetchIdToken?: (audience: string) => Promise<string>;
  deadlineMs?: number;
};

function fetchGoogleIdToken(audience: string): Promise<string> {
  return new GoogleAuth()
    .getIdTokenClient(audience)
    .then((client) => client.idTokenProvider.fetchIdToken(audience));
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error), {
      once: true,
    });
    work.then(resolve, reject);
  });
}

async function requestEvidence(
  options: EInvoiceValidatorOptions,
  profile: EInvoiceValidationProfile,
  xml: Buffer,
  xmlSha256: string,
): Promise<unknown> {
  const signal = AbortSignal.timeout(
    options.deadlineMs ?? EINVOICE_VALIDATOR_DEADLINE_MS,
  );
  const token = await untilAborted(
    (options.fetchIdToken ?? fetchGoogleIdToken)(options.serviceUrl),
    signal,
  );
  const url = new URL('/validate', options.serviceUrl);
  url.searchParams.set('profileCode', profile.profileCode);
  url.searchParams.set('profileVersion', profile.profileVersion);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/xml',
      'X-Content-Sha256': xmlSha256,
    },
    body: new Uint8Array(xml),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Validator answered HTTP ${response.status}.`);
  }
  return response.json();
}

function isBound(
  evidence: EInvoiceValidationEvidence,
  profile: EInvoiceValidationProfile,
  xmlSha256: string,
): boolean {
  return (
    evidence.xmlSha256 === xmlSha256 &&
    evidence.profileCode === profile.profileCode &&
    evidence.profileVersion === profile.profileVersion &&
    evidence.validatorVersion === profile.validatorVersion &&
    evidence.bundleVersion === profile.bundleVersion &&
    evidence.bundleSha256 === profile.bundleSha256
  );
}

export async function validateEInvoiceCandidate(
  options: EInvoiceValidatorOptions,
  profile: EInvoiceValidationProfile,
  xml: Buffer,
): Promise<EInvoiceValidationEvidence> {
  const xmlSha256 = createHash('sha256').update(xml).digest('hex');
  let payload: unknown;
  try {
    payload = await requestEvidence(options, profile, xml, xmlSha256);
  } catch (error) {
    throw new EInvoiceValidatorError(
      'VALIDATOR_UNAVAILABLE',
      'The e-invoice validator did not return a result in time.',
      { cause: error },
    );
  }
  const parsed = evidenceSchema.safeParse(payload);
  if (!parsed.success || !isBound(parsed.data, profile, xmlSha256)) {
    throw new EInvoiceValidatorError(
      'EVIDENCE_MISMATCH',
      'The validator evidence does not match the candidate and pinned rules.',
    );
  }
  return parsed.data;
}
