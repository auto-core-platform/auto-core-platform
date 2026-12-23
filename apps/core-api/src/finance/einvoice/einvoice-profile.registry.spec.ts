import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validatorDirectory } from '../../../test/support/kosit-validator.js';
import {
  type EInvoiceProfileRequest,
  einvoiceProfiles,
  resolveEInvoiceProfile,
} from './einvoice-profile.registry.js';

const bundleDirectories = {
  ZUGFERD_EN16931: 'facturx-en16931-1.10.0',
  XRECHNUNG_CII_3_0: 'xrechnung-cii-3.0.2',
};

function requestFor(
  profileCode: keyof typeof bundleDirectories,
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

describe('EInvoiceProfileRegistry (AUT-4290)', () => {
  it.each(einvoiceProfiles)(
    '$profileCode pins the checksums of every rule, schema and code list file',
    (profile) => {
      const directory = join(
        validatorDirectory,
        'bundles',
        bundleDirectories[profile.profileCode],
      );
      const manifest = join(directory, 'manifest.sha256');
      expect(sha256(manifest)).toBe(profile.bundleSha256);
      const entries = readFileSync(manifest, 'utf8').trim().split('\n');
      for (const entry of entries) {
        const [digest, file] = entry.split('  ');
        expect([file, sha256(join(directory, file))]).toEqual([file, digest]);
      }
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
