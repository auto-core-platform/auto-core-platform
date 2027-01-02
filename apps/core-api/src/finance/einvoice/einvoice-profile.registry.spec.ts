import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validatorDirectory } from '../../../test/support/kosit-validator.js';
import {
  type EInvoiceProfile,
  type EInvoiceProfileRequest,
  einvoiceProfiles,
  inboundEInvoiceProfiles,
  resolveEInvoiceProfile,
  resolveInboundEInvoiceProfile,
} from './einvoice-profile.registry.js';

const bundleDirectories = {
  ZUGFERD_EN16931: 'facturx-en16931-1.10.0',
  XRECHNUNG_CII_3_0: 'xrechnung-cii-3.0.2',
  XRECHNUNG_UBL_3_0: 'xrechnung-ubl-3.0.2',
};

function requestFor(
  profileCode: EInvoiceProfile['profileCode'],
): EInvoiceProfileRequest {
  const profile = einvoiceProfiles.find(
    (entry) => entry.profileCode === profileCode,
  )!;
  return {
    direction: 'OUTBOUND',
    profileCode,
    profileVersion: profile.profileVersion,
    syntax: 'CII',
    bundleVersion: profile.bundleVersion,
    issueDate: '2027-01-04',
  };
}

const sha256 = (path: string) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

function expectPinnedBundle(
  profileCode: keyof typeof bundleDirectories,
  bundleSha256: string,
) {
  const directory = join(
    validatorDirectory,
    'bundles',
    bundleDirectories[profileCode],
  );
  const manifest = join(directory, 'manifest.sha256');
  expect(sha256(manifest)).toBe(bundleSha256);
  const entries = readFileSync(manifest, 'utf8').trim().split('\n');
  for (const entry of entries) {
    const [digest, file] = entry.split('  ');
    expect([file, sha256(join(directory, file))]).toEqual([file, digest]);
  }
}

describe('EInvoiceProfileRegistry (AUT-4290)', () => {
  it.each(einvoiceProfiles)(
    '$profileCode pins the checksums of every rule, schema and code list file',
    (profile) => {
      expectPinnedBundle(profile.profileCode, profile.bundleSha256);
      expect(resolveEInvoiceProfile(requestFor(profile.profileCode))).toBe(
        profile,
      );
    },
  );

  it.each<[string, Partial<EInvoiceProfileRequest>]>([
    ['MINIMUM', { profileCode: 'ZUGFERD_MINIMUM' }],
    ['BASIC WL', { profileCode: 'ZUGFERD_BASIC_WL' }],
    ['an unknown profile version', { profileVersion: '2.7' }],
    ['an unknown rule bundle', { bundleVersion: '1.11.0' }],
    ['another syntax', { syntax: 'UBL' }],
    ['the inbound direction', { direction: 'INBOUND' }],
  ])('refuses %s without falling back', (_label, change) => {
    expect(() =>
      resolveEInvoiceProfile({ ...requestFor('ZUGFERD_EN16931'), ...change }),
    ).toThrow(
      expect.objectContaining({ reason: 'UNSUPPORTED_PROFILE' }) as Error,
    );
  });

  it.each(['31.12.2026', '2027-1-4', '2027-01-04T00:00:00Z', ''])(
    'refuses the malformed invoice date "%s"',
    (issueDate) => {
      expect(() =>
        resolveEInvoiceProfile({
          ...requestFor('ZUGFERD_EN16931'),
          issueDate,
        }),
      ).toThrow(
        expect.objectContaining({ reason: 'INVALID_ISSUE_DATE' }) as Error,
      );
    },
  );

  it('keeps ZUGFeRD 2.6 closed before 2027-01-04', () => {
    expect(() =>
      resolveEInvoiceProfile({
        ...requestFor('ZUGFERD_EN16931'),
        issueDate: '2027-01-03',
      }),
    ).toThrow(
      expect.objectContaining({ reason: 'PROFILE_NOT_YET_VALID' }) as Error,
    );
    expect(
      resolveEInvoiceProfile({
        ...requestFor('XRECHNUNG_CII_3_0'),
        issueDate: '2027-01-03',
      }).appliesBrDe,
    ).toBe(true);
  });
});

describe('inbound e-invoice profiles (AUT-4301)', () => {
  const xrechnungGuideline =
    'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';

  it('lists what a supplier may send, without a start date', () => {
    expect(
      inboundEInvoiceProfiles.map((profile) => [
        profile.direction,
        profile.profileCode,
        profile.syntax,
        profile.validFrom,
      ]),
    ).toEqual([
      ['INBOUND', 'ZUGFERD_EN16931', 'CII', null],
      ['INBOUND', 'XRECHNUNG_CII_3_0', 'CII', null],
      ['INBOUND', 'XRECHNUNG_UBL_3_0', 'UBL', null],
    ]);
  });

  it('keeps XRechnung UBL out of the outbound list', () => {
    expect(einvoiceProfiles.map((profile) => profile.profileCode)).toEqual([
      'ZUGFERD_EN16931',
      'XRECHNUNG_CII_3_0',
    ]);
  });

  it.each(inboundEInvoiceProfiles)(
    '$profileCode pins its rule bundle',
    (profile) => expectPinnedBundle(profile.profileCode, profile.bundleSha256),
  );

  it.each([
    ['CII', 'urn:cen.eu:en16931:2017', 'ZUGFERD_EN16931'],
    ['CII', xrechnungGuideline, 'XRECHNUNG_CII_3_0'],
    ['UBL', xrechnungGuideline, 'XRECHNUNG_UBL_3_0'],
  ])('resolves %s with %s', (syntax, guidelineId, profileCode) => {
    expect(
      resolveInboundEInvoiceProfile(syntax, guidelineId)?.profileCode,
    ).toBe(profileCode);
  });

  it.each<[string, string | null]>([
    ['UBL', 'urn:cen.eu:en16931:2017'],
    ['CII', 'urn:factur-x.eu:1p0:minimum'],
    ['UBL', `${xrechnungGuideline}#conformant#urn:example`],
    ['EDIFACT', xrechnungGuideline],
    ['CII', ''],
    ['CII', null],
  ])('answers null for %s with %s', (syntax, guidelineId) => {
    expect(resolveInboundEInvoiceProfile(syntax, guidelineId)).toBeNull();
  });
});
