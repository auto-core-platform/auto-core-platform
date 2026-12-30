/**
 * Code-owned e-invoice profile contracts (AUT-4290, ADR-0054 section 2). Pure: no database,
 * network or clock. Every dimension must match exactly; there is no fallback to a newer release.
 */
export type EInvoiceProfile = {
  direction: 'OUTBOUND';
  profileCode: 'ZUGFERD_EN16931' | 'XRECHNUNG_CII_3_0';
  profileVersion: string;
  syntax: 'CII';
  /** First invoice date (YYYY-MM-DD) the release may be used for. */
  validFrom: string | null;
  /** BT-24, the CII guideline context parameter. */
  guidelineId: string;
  /** BT-23, where the profile requires one. */
  businessProcessId: string | null;
  appliesBrDe: boolean;
  validatorVersion: string;
  bundleVersion: string;
  /** SHA-256 of the bundle's `manifest.sha256`. */
  bundleSha256: string;
};

export const einvoiceProfiles: readonly EInvoiceProfile[] = [
  {
    direction: 'OUTBOUND',
    profileCode: 'ZUGFERD_EN16931',
    profileVersion: '2.6',
    syntax: 'CII',
    validFrom: '2027-01-04',
    guidelineId: 'urn:cen.eu:en16931:2017',
    businessProcessId: null,
    appliesBrDe: false,
    validatorVersion: '1.6.3',
    bundleVersion: '1.10.0',
    bundleSha256:
      'cbc12e6d412a3c8736b65e35c88ecbd6afc8210cf3d8a20e6413193f9e541474',
  },
  {
    direction: 'OUTBOUND',
    profileCode: 'XRECHNUNG_CII_3_0',
    profileVersion: '3.0.2',
    syntax: 'CII',
    validFrom: null,
    guidelineId:
      'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    businessProcessId: 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    appliesBrDe: true,
    validatorVersion: '1.6.3',
    bundleVersion: '2026-08-31',
    bundleSha256:
      '0c6cb9106a2a4dd5160240022fb678faebf4b80639d0c8c4d4638cab904737cf',
  },
];

/**
 * Contracts for e-invoices received from suppliers (AUT-4301, ADR-0054 section 8). The outbound
 * type stays narrow: XRechnung UBL is only read, never written.
 */
export type InboundEInvoiceProfile = Omit<
  EInvoiceProfile,
  'direction' | 'profileCode' | 'syntax'
> & { direction: 'INBOUND' } & (
    | Pick<EInvoiceProfile, 'profileCode' | 'syntax'>
    | { profileCode: 'XRECHNUNG_UBL_3_0'; syntax: 'UBL' }
  );

export const inboundEInvoiceProfiles: readonly InboundEInvoiceProfile[] = [
  // The same rules as outbound. No start date: a supplier may send an older ZUGFeRD release with
  // the same guideline.
  ...einvoiceProfiles.map((profile) => ({
    ...profile,
    direction: 'INBOUND' as const,
    validFrom: null,
  })),
  {
    direction: 'INBOUND',
    profileCode: 'XRECHNUNG_UBL_3_0',
    profileVersion: '3.0.2',
    syntax: 'UBL',
    validFrom: null,
    guidelineId:
      'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    businessProcessId: 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    appliesBrDe: true,
    validatorVersion: '1.6.3',
    bundleVersion: '2026-08-31',
    bundleSha256:
      '37afe0de4e728c424e75815019f6ffa34d8ca774554ac00112a820f0b092d11c',
  },
];

/** The exact match for the syntax and BT-24 of a received file, or null. No fallback. */
export function resolveInboundEInvoiceProfile(
  syntax: string,
  guidelineId: string | null,
): InboundEInvoiceProfile | null {
  return (
    inboundEInvoiceProfiles.find(
      (profile) =>
        profile.syntax === syntax && profile.guidelineId === guidelineId,
    ) ?? null
  );
}

export type EInvoiceProfileRequest = {
  direction: string;
  profileCode: string;
  profileVersion: string;
  syntax: string;
  bundleVersion: string;
  /** Invoice date as YYYY-MM-DD. */
  issueDate: string;
};

export class EInvoiceProfileError extends Error {
  constructor(
    readonly reason:
      'UNSUPPORTED_PROFILE' | 'INVALID_ISSUE_DATE' | 'PROFILE_NOT_YET_VALID',
    message: string,
  ) {
    super(message);
    this.name = 'EInvoiceProfileError';
  }
}

export function resolveEInvoiceProfile(
  request: EInvoiceProfileRequest,
): EInvoiceProfile {
  const profile = einvoiceProfiles.find(
    (candidate) =>
      candidate.direction === request.direction &&
      candidate.profileCode === request.profileCode &&
      candidate.profileVersion === request.profileVersion &&
      candidate.syntax === request.syntax &&
      candidate.bundleVersion === request.bundleVersion,
  );
  if (!profile) {
    throw new EInvoiceProfileError(
      'UNSUPPORTED_PROFILE',
      `No e-invoice profile is registered for ${request.direction} ${request.profileCode} ${request.profileVersion} ${request.syntax} with bundle ${request.bundleVersion}.`,
    );
  }
  // The gate below compares strings, so only the ISO form may reach it.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(request.issueDate)) {
    throw new EInvoiceProfileError(
      'INVALID_ISSUE_DATE',
      'The invoice date must be given as YYYY-MM-DD.',
    );
  }
  if (profile.validFrom && request.issueDate < profile.validFrom) {
    throw new EInvoiceProfileError(
      'PROFILE_NOT_YET_VALID',
      `${profile.profileCode} ${profile.profileVersion} is valid from ${profile.validFrom}.`,
    );
  }
  return profile;
}
